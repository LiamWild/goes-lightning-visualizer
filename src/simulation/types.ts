import type { GeoPosition } from '../types/geo'

export type SimulationPresetId = 'quiet' | 'summer' | 'outbreak'

export interface StormCell {
  id: string
  center: GeoPosition
  radiusKm: number
  movementDirectionDegrees: number
  movementSpeedKph: number
  electricalIntensity: number
  trend: number
}
