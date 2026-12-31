import { PLAYBACK_SPEEDS, type PlaybackSpeed } from '../replay/replayConfig'
import type { ReplayMode } from '../replay/types'

interface ReplayTimelineProps {
  mode: ReplayMode
  time: number
  minimum: number
  maximum: number
  epochTime: number
  speed: PlaybackSpeed
  available: boolean
  isNoaa: boolean
  onScrub: (time: number) => void
  onTogglePlayback: () => void
  onReturnToLive: () => void
  onSpeedChange: (speed: PlaybackSpeed) => void
}

const replayDateFormat = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
  timeZoneName: 'short',
})

export function ReplayTimeline({
  mode,
  time,
  minimum,
  maximum,
  epochTime,
  speed,
  available,
  isNoaa,
  onScrub,
  onTogglePlayback,
  onReturnToLive,
  onSpeedChange,
}: ReplayTimelineProps) {
  const isLive = mode === 'live'
  const isCatchingUp = mode === 'catching-up'
  const timeLabel = replayDateFormat.format(epochTime)

  return (
    <section className="replay-timeline" aria-label="Lightning replay">
      <div className="replay-timeline__header">
        <h2>{isNoaa ? 'Lightning replay' : 'Demo timeline'}</h2>
        <span className="replay-timeline__time">
          {!available ? 'No history available' : isLive ? 'Latest' : timeLabel}
        </span>
        <button
          type="button"
          disabled={isLive || isCatchingUp}
          onClick={onReturnToLive}
        >
          {isCatchingUp ? 'Returning…' : isNoaa ? 'Go live' : 'Go to latest'}
        </button>
      </div>
      <div className="replay-timeline__controls">
        <button
          type="button"
          className="replay-timeline__action"
          disabled={!available || isCatchingUp}
          onClick={onTogglePlayback}
        >
          {mode === 'playing' || isLive ? 'Pause' : 'Play'}
        </button>
        <input
          className="replay-timeline__scrubber"
          type="range"
          aria-label="Replay timeline"
          aria-valuetext={timeLabel}
          disabled={!available || isCatchingUp}
          min={minimum}
          max={maximum}
          step={100}
          value={Math.min(maximum, Math.max(minimum, time))}
          onChange={(event) => onScrub(Number(event.target.value))}
        />
        <select
          className="replay-timeline__speed"
          aria-label="Playback speed"
          disabled={!available || isCatchingUp}
          value={speed}
          onChange={(event) => onSpeedChange(Number(event.target.value) as PlaybackSpeed)}
        >
          {PLAYBACK_SPEEDS.map((playbackSpeed) => (
            <option key={playbackSpeed} value={playbackSpeed}>{playbackSpeed}x</option>
          ))}
        </select>
      </div>
    </section>
  )
}
