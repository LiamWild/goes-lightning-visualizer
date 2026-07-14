export type Point3 = [number, number, number]

export type LightningSourceId = 'simulated' | 'recorded' | 'live'
export type LightningEventSource = LightningSourceId | 'manual'

export interface LightningEvent {
  id: string
  timestamp: string
  latitude: number
  longitude: number
  source: LightningEventSource
  eventType?: string
  intensity?: number
  energy?: number
  amperage?: number
  position: Point3
  createdAt: number
  stormCellId?: string
}

export function getLightningIntensity(event: LightningEvent) {
  if (typeof event.intensity === 'number' && Number.isFinite(event.intensity)) {
    return Math.min(1, Math.max(0.05, event.intensity))
  }

  if (typeof event.amperage === 'number' && Number.isFinite(event.amperage)) {
    return Math.min(1, Math.max(0.2, Math.abs(event.amperage) / 50_000))
  }

  return 0.65
}

export interface StormCellVisualState {
  id: string
  position: Point3
  radiusKm: number
  intensity: number
  trend: number
  label?: string
  latitude?: number
  longitude?: number
  flashes5m?: number
  flashes15m?: number
  flashes60m?: number
  flashesPerMinute?: number
  firstSeen?: string
  lastSeen?: string
  movementDirectionDegrees?: number
  movementSpeedKph?: number
}
