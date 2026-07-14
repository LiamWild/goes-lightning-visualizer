import type { StormCellVisualState } from '../types/lightning'

export type ReplayMode = 'live' | 'paused' | 'playing' | 'catching-up'

export interface StormCellFrame {
  capturedAt: number
  cells: StormCellVisualState[]
}
