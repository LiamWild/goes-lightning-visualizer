import type { LightningEvent, LightningSourceId } from '../types/lightning'
import { geoPositionToScene } from '../utils/floridaGeometry'

export interface ExternalLightningEvent {
  id: string
  timestamp: string
  latitude: number
  longitude: number
  eventType?: string
  intensity?: number
  energy?: number
  amperage?: number
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function optionalFiniteNumber(value: unknown) {
  return value === undefined || (typeof value === 'number' && Number.isFinite(value))
}

export function parseExternalLightningEvent(value: unknown): ExternalLightningEvent | null {
  if (!isObject(value)) return null

  const { id, timestamp, latitude, longitude, eventType, intensity, energy, amperage } = value
  if (typeof id !== 'string' || id.trim().length === 0) return null
  if (typeof timestamp !== 'string' || !Number.isFinite(Date.parse(timestamp))) return null
  if (typeof latitude !== 'number' || !Number.isFinite(latitude) || latitude < -90 || latitude > 90) {
    return null
  }
  if (typeof longitude !== 'number' || !Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
    return null
  }
  if (eventType !== undefined && typeof eventType !== 'string') return null
  if (
    !optionalFiniteNumber(intensity)
    || !optionalFiniteNumber(energy)
    || !optionalFiniteNumber(amperage)
  ) return null

  const parsedIntensity = typeof intensity === 'number' ? intensity : undefined
  const parsedEnergy = typeof energy === 'number' ? energy : undefined
  const parsedAmperage = typeof amperage === 'number' ? amperage : undefined

  return {
    id: id.trim(),
    timestamp,
    latitude,
    longitude,
    ...(eventType === undefined ? {} : { eventType }),
    ...(parsedIntensity === undefined ? {} : { intensity: parsedIntensity }),
    ...(parsedEnergy === undefined ? {} : { energy: parsedEnergy }),
    ...(parsedAmperage === undefined ? {} : { amperage: parsedAmperage }),
  }
}

export function parseNoaaLightningEvent(value: unknown): ExternalLightningEvent | null {
  return isObject(value) && value.source === 'goes-glm' ? parseExternalLightningEvent(value) : null
}

export function normalizeLightningEvent(
  event: ExternalLightningEvent,
  source: LightningSourceId,
  createdAt = performance.now(),
  id = event.id,
): LightningEvent {
  return {
    ...event,
    id,
    source,
    position: geoPositionToScene([event.longitude, event.latitude]),
    createdAt,
  }
}
