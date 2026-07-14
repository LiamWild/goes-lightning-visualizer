import { PLAYBACK_SPEEDS, type PlaybackSpeed } from '../replay/replayConfig'
import type { ReplayMode } from '../replay/types'

interface ReplayTimelineProps {
  mode: ReplayMode
  time: number
  minimum: number
  maximum: number
  epochTime: number
  speed: PlaybackSpeed
  archiveLoading: boolean
  onScrub: (time: number) => void
  onTogglePlayback: () => void
  onReturnToLive: () => void
  onSpeedChange: (speed: PlaybackSpeed) => void
}

export function ReplayTimeline({
  mode,
  time,
  minimum,
  maximum,
  epochTime,
  speed,
  archiveLoading,
  onScrub,
  onTogglePlayback,
  onReturnToLive,
  onSpeedChange,
}: ReplayTimelineProps) {
  const isLive = mode === 'live'
  const isCatchingUp = mode === 'catching-up'
  const timeLabel = new Date(epochTime).toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })

  return (
    <nav className="replay-timeline" aria-label="Lightning replay" aria-busy={archiveLoading}>
      <button
        type="button"
        className="replay-timeline__action"
        disabled={isCatchingUp}
        onClick={onTogglePlayback}
      >
        {mode === 'playing' || isLive ? 'pause' : 'play'}
      </button>
      <input
        className="replay-timeline__scrubber"
        type="range"
        aria-label="Replay timeline"
        min={minimum}
        max={maximum}
        step={100}
        value={Math.min(maximum, Math.max(minimum, time))}
        onChange={(event) => onScrub(Number(event.target.value))}
      />
      <span className="replay-timeline__time">
        {archiveLoading && !isLive ? 'loading' : timeLabel}
      </span>
      <select
        className="replay-timeline__speed"
        aria-label="Playback speed"
        value={speed}
        onChange={(event) => onSpeedChange(Number(event.target.value) as PlaybackSpeed)}
      >
        {PLAYBACK_SPEEDS.map((playbackSpeed) => (
          <option key={playbackSpeed} value={playbackSpeed}>{playbackSpeed}x</option>
        ))}
      </select>
      <button
        type="button"
        className={`replay-timeline__live${isLive ? ' replay-timeline__live--active' : ''}`}
        disabled={isLive || isCatchingUp}
        onClick={onReturnToLive}
      >
        {isCatchingUp ? 'syncing' : 'live'}
      </button>
    </nav>
  )
}
