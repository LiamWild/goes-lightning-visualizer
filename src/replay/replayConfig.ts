export const REPLAY_CONFIG = {
  retentionMs: 60 * 60_000,
  archiveRetentionMs: 24 * 60 * 60_000,
  archiveHistoryWindowMs: 60 * 60_000,
  archivePrefetchMs: 15 * 60_000,
  cellSnapshotIntervalMs: 1_000,
  liveClockIntervalMs: 250,
  liveTransitionMs: 700,
} as const

export const PLAYBACK_SPEEDS = [1, 2, 4, 8] as const

export type PlaybackSpeed = typeof PLAYBACK_SPEEDS[number]
