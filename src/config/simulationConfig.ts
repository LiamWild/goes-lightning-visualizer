import type { SimulationPresetId } from '../simulation/types'

interface SimulationPreset {
  label: string
  cellCount: number
  strikesPerMinutePerCell: number
  intensityRange: readonly [number, number]
  radiusRangeKm: readonly [number, number]
  speedRangeKph: readonly [number, number]
  lifetimeRangeMs: readonly [number, number]
}

export const DEFAULT_SIMULATION_PRESET: SimulationPresetId = 'summer'

export const SIMULATION_PRESETS: Record<SimulationPresetId, SimulationPreset> = {
  quiet: {
    label: 'Quiet',
    cellCount: 1,
    strikesPerMinutePerCell: 6,
    intensityRange: [0.2, 0.46],
    radiusRangeKm: [28, 48],
    speedRangeKph: [18, 34],
    lifetimeRangeMs: [85_000, 145_000],
  },
  summer: {
    label: 'Typical summer afternoon',
    cellCount: 2,
    strikesPerMinutePerCell: 17,
    intensityRange: [0.46, 0.78],
    radiusRangeKm: [38, 68],
    speedRangeKph: [24, 48],
    lifetimeRangeMs: [100_000, 175_000],
  },
  outbreak: {
    label: 'Intense outbreak',
    cellCount: 3,
    strikesPerMinutePerCell: 30,
    intensityRange: [0.72, 1],
    radiusRangeKm: [52, 88],
    speedRangeKph: [36, 68],
    lifetimeRangeMs: [115_000, 195_000],
  },
}

export const SIMULATION_TICK_MS = 250
export const SIMULATION_MOVEMENT_TIME_SCALE = 7
