import {
  SIMULATION_MOVEMENT_TIME_SCALE,
  SIMULATION_PRESETS,
  SIMULATION_TICK_MS,
} from '../config/simulationConfig'
import type {
  ConnectionStatus,
  LightningEventHandler,
  SourceStatusHandler,
  StormCellHandler,
  StormCellLightningSource,
} from '../sources/types'
import type { GeoBoundaryFeatureCollection, GeoPosition } from '../types/geo'
import {
  createRandomFloridaGeoPosition,
  geoPositionToScene,
  isGeoPointInFlorida,
} from '../utils/floridaGeometry'
import type {
  SimulationPresetId,
  StormCell,
} from './types'

interface SimulatedStormCell extends StormCell {
  ageMs: number
  lifetimeMs: number
  peakIntensity: number
  nextTrendChangeMs: number
}

function randomBetween(min: number, max: number) {
  return min + Math.random() * (max - min)
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value))
}

function offsetGeoPosition(
  [longitude, latitude]: GeoPosition,
  eastKm: number,
  northKm: number,
): GeoPosition {
  const latitudeOffset = northKm / 111.32
  const longitudeOffset = eastKm / (111.32 * Math.cos(latitude * Math.PI / 180))
  return [longitude + longitudeOffset, latitude + latitudeOffset]
}

export class SimulatedLightningSource implements StormCellLightningSource {
  readonly name = 'Simulated'
  readonly source = 'simulated' as const
  private cells: SimulatedStormCell[] = []
  private intervalId: number | null = null
  private lastTickMs = 0
  private eventSerial = 1
  private cellSerial = 1
  private readonly sessionId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`
  private onEvent: LightningEventHandler | null = null
  private onStatus: SourceStatusHandler | null = null
  private cellHandlers = new Set<StormCellHandler>()
  private currentStatus: ConnectionStatus = 'offline'
  private readonly boundary: GeoBoundaryFeatureCollection
  private readonly presetId: SimulationPresetId

  constructor(
    boundary: GeoBoundaryFeatureCollection,
    presetId: SimulationPresetId,
  ) {
    this.boundary = boundary
    this.presetId = presetId
  }

  get status() {
    return this.currentStatus
  }

  connect(onEvent: LightningEventHandler, onStatus: SourceStatusHandler) {
    this.disconnect()
    this.onEvent = onEvent
    this.onStatus = onStatus
    this.lastTickMs = performance.now()
    this.reconcileCells()
    this.publishCells()
    this.intervalId = window.setInterval(() => this.tick(), SIMULATION_TICK_MS)
    this.setStatus('connected')
  }

  disconnect() {
    if (this.intervalId !== null) window.clearInterval(this.intervalId)
    this.cellHandlers.forEach((handler) => handler([]))
    this.intervalId = null
    this.onEvent = null
    this.cells = []
    this.setStatus('offline')
    this.onStatus = null
  }

  subscribeCells(onCells: StormCellHandler) {
    this.cellHandlers.add(onCells)
    onCells(this.cells.map((cell) => this.toVisualCell(cell)))
    return () => {
      this.cellHandlers.delete(onCells)
      onCells([])
    }
  }

  private setStatus(status: ConnectionStatus) {
    this.currentStatus = status
    this.onStatus?.(status)
  }

  private createCell(): SimulatedStormCell {
    const preset = SIMULATION_PRESETS[this.presetId]
    const peakIntensity = randomBetween(...preset.intensityRange)
    const initialIntensity = Math.max(0.08, peakIntensity * randomBetween(0.28, 0.5))

    return {
      id: `cell-${this.cellSerial++}`,
      center: createRandomFloridaGeoPosition(this.boundary),
      radiusKm: randomBetween(...preset.radiusRangeKm) * randomBetween(0.72, 0.9),
      movementDirectionDegrees: randomBetween(25, 125),
      movementSpeedKph: randomBetween(...preset.speedRangeKph),
      electricalIntensity: initialIntensity,
      trend: randomBetween(0.52, 0.88),
      ageMs: 0,
      lifetimeMs: randomBetween(...preset.lifetimeRangeMs),
      peakIntensity,
      nextTrendChangeMs: randomBetween(7_000, 14_000),
    }
  }

  private reconcileCells() {
    const desiredCellCount = SIMULATION_PRESETS[this.presetId].cellCount
    while (this.cells.length < desiredCellCount) this.cells.push(this.createCell())
  }

  private tick() {
    const now = performance.now()
    const deltaMs = Math.min(1_000, now - this.lastTickMs)
    this.lastTickMs = now

    this.updateCells(deltaMs)
    this.emitCellLightning(deltaMs, now)
    this.cells = this.cells.filter((cell) => (
      cell.ageMs < cell.lifetimeMs && cell.electricalIntensity > 0.025
    ))
    this.reconcileCells()
    this.publishCells()
  }

  private publishCells() {
    const cells = this.cells.map((cell) => this.toVisualCell(cell))
    this.cellHandlers.forEach((handler) => handler(cells))
  }

  private toVisualCell(cell: SimulatedStormCell) {
    return {
      id: cell.id,
      longitude: cell.center[0],
      latitude: cell.center[1],
      position: geoPositionToScene(cell.center),
      radiusKm: cell.radiusKm,
      intensity: cell.electricalIntensity,
      trend: cell.trend,
    }
  }

  private updateCells(deltaMs: number) {
    const deltaHours = deltaMs / 3_600_000 * SIMULATION_MOVEMENT_TIME_SCALE
    const deltaMinutes = deltaMs / 60_000

    this.cells.forEach((cell) => {
      cell.ageMs += deltaMs
      const lifecycle = cell.ageMs / cell.lifetimeMs

      if (cell.ageMs >= cell.nextTrendChangeMs) {
        if (lifecycle < 0.28) {
          cell.trend = randomBetween(0.48, 0.92)
        } else if (lifecycle > 0.68) {
          cell.trend = randomBetween(-0.95, -0.48)
        } else {
          cell.trend = randomBetween(-0.22, 0.28)
        }
        cell.nextTrendChangeMs = cell.ageMs + randomBetween(8_000, 17_000)
      }

      const directionRadians = cell.movementDirectionDegrees * Math.PI / 180
      const travelKm = cell.movementSpeedKph * deltaHours
      cell.center = offsetGeoPosition(
        cell.center,
        Math.sin(directionRadians) * travelKm,
        Math.cos(directionRadians) * travelKm,
      )

      const intensityNoise = randomBetween(-0.015, 0.015) * deltaMs / 1_000
      cell.electricalIntensity = clamp(
        cell.electricalIntensity + cell.trend * deltaMinutes + intensityNoise,
        0,
        cell.peakIntensity,
      )
      cell.radiusKm = clamp(cell.radiusKm + cell.trend * deltaMinutes * 4, 22, 96)

      if (!isGeoPointInFlorida(cell.center, this.boundary) && lifecycle > 0.45) {
        cell.trend = Math.min(cell.trend, -0.52)
      }
    })
  }

  private emitCellLightning(deltaMs: number, now: number) {
    const preset = SIMULATION_PRESETS[this.presetId]

    this.cells.forEach((cell) => {
      const expectedStrikes = preset.strikesPerMinutePerCell
        * Math.pow(cell.electricalIntensity, 1.35)
        * deltaMs / 60_000
      const strikeCount = Math.floor(expectedStrikes)
        + (Math.random() < expectedStrikes % 1 ? 1 : 0)

      for (let index = 0; index < strikeCount; index += 1) {
        const geoPosition = this.sampleStrikePosition(cell)
        if (!geoPosition || !this.onEvent) continue

        const [longitude, latitude] = geoPosition

        this.onEvent({
          id: `sim-${this.sessionId}-${this.eventSerial++}`,
          timestamp: new Date().toISOString(),
          latitude,
          longitude,
          source: this.source,
          position: geoPositionToScene(geoPosition),
          createdAt: now,
          intensity: clamp(cell.electricalIntensity * randomBetween(0.78, 1.18), 0.2, 1),
          stormCellId: cell.id,
        })
      }
    })
  }

  private sampleStrikePosition(cell: SimulatedStormCell): GeoPosition | null {
    for (let attempt = 0; attempt < 24; attempt += 1) {
      const angle = Math.random() * Math.PI * 2
      const radialBias = Math.pow(Math.random(), 1.85)
      const distanceKm = cell.radiusKm * radialBias
      const candidate = offsetGeoPosition(
        cell.center,
        Math.cos(angle) * distanceKm,
        Math.sin(angle) * distanceKm,
      )

      if (isGeoPointInFlorida(candidate, this.boundary)) return candidate
    }

    return isGeoPointInFlorida(cell.center, this.boundary) ? cell.center : null
  }
}
