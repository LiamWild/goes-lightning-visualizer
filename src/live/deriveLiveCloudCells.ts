import { VISUAL_CONFIG } from '../config/visualConfig'
import type { LightningEvent, StormCellVisualState } from '../types/lightning'

const CELL_SIZE_DEGREES = 0.55
const MAX_CELLS = 5

interface CellAccumulator {
  count: number
  weightedLongitude: number
  weightedLatitude: number
  weight: number
}

export function deriveLiveCloudCells(events: LightningEvent[], sampleTime: number) {
  const cells = new Map<string, CellAccumulator>()

  events.forEach((event) => {
    const age = sampleTime - event.createdAt
    if (age < 0 || age > VISUAL_CONFIG.strike.activityRetentionMs) return
    const recency = Math.exp(-age / 75_000)
    const gridLongitude = Math.round(event.longitude / CELL_SIZE_DEGREES)
    const gridLatitude = Math.round(event.latitude / CELL_SIZE_DEGREES)
    const id = `observed-${gridLongitude}-${gridLatitude}`
    const current = cells.get(id) ?? {
      count: 0,
      weightedLongitude: 0,
      weightedLatitude: 0,
      weight: 0,
    }
    current.count += 1
    current.weight += recency
    current.weightedLongitude += event.longitude * recency
    current.weightedLatitude += event.latitude * recency
    cells.set(id, current)
  })

  return [...cells.entries()]
    .sort(([, a], [, b]) => b.weight - a.weight)
    .slice(0, MAX_CELLS)
    .map(([id, cell]): StormCellVisualState => ({
      id,
      // The active geographic projection assigns the final scene position.
      position: [0, VISUAL_CONFIG.florida.surfaceZ, 0],
      longitude: cell.weightedLongitude / Math.max(cell.weight, 0.001),
      latitude: cell.weightedLatitude / Math.max(cell.weight, 0.001),
      radiusKm: Math.min(55, 18 + cell.count * 4),
      intensity: Math.min(1, 0.18 + cell.weight * 0.16),
      trend: 0,
    }))
}
