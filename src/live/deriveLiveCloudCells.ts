import { VISUAL_CONFIG } from '../config/visualConfig'
import type { LightningEvent, StormCellVisualState } from '../types/lightning'

const CELL_SIZE = 0.8
const MAX_CELLS = 5

interface CellAccumulator {
  count: number
  weightedX: number
  weightedZ: number
  weight: number
}

export function deriveLiveCloudCells(events: LightningEvent[], sampleTime: number) {
  const cells = new Map<string, CellAccumulator>()

  events.forEach((event) => {
    const age = sampleTime - event.createdAt
    if (age < 0 || age > VISUAL_CONFIG.strike.activityRetentionMs) return
    const recency = Math.exp(-age / 75_000)
    const gridX = Math.round(event.position[0] / CELL_SIZE)
    const gridZ = Math.round(event.position[2] / CELL_SIZE)
    const id = `observed-${gridX}-${gridZ}`
    const current = cells.get(id) ?? { count: 0, weightedX: 0, weightedZ: 0, weight: 0 }
    current.count += 1
    current.weight += recency
    current.weightedX += event.position[0] * recency
    current.weightedZ += event.position[2] * recency
    cells.set(id, current)
  })

  return [...cells.entries()]
    .sort(([, a], [, b]) => b.weight - a.weight)
    .slice(0, MAX_CELLS)
    .map(([id, cell]): StormCellVisualState => ({
      id,
      position: [
        cell.weightedX / Math.max(cell.weight, 0.001),
        VISUAL_CONFIG.florida.surfaceZ,
        cell.weightedZ / Math.max(cell.weight, 0.001),
      ],
      radiusKm: Math.min(55, 18 + cell.count * 4),
      intensity: Math.min(1, 0.18 + cell.weight * 0.16),
      trend: 0,
    }))
}
