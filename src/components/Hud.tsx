import { SIMULATION_PRESETS } from '../config/simulationConfig'
import { CLOUD_QUALITY, type CloudQuality } from '../config/visualConfig'
import type { CloudFieldDebugMode } from '../clouds/weatherIntensityField'
import type { SourcePlaybackSpeed } from '../sources/RecordedLightningSource'
import type { ConnectionStatus } from '../sources/types'
import type { LiveProviderHealth } from '../live/liveProviderHealth'
import type { SimulationPresetId } from '../simulation/types'
import type { LightningSourceId } from '../types/lightning'

const SOURCE_LABELS: Record<LightningSourceId, string> = {
  simulated: 'SIMULATED',
  recorded: 'REPLAY',
  live: 'LIVE NOAA GLM',
}

interface HudProps {
  strikeCount: number
  sourceMode: LightningSourceId
  sourceEnabled: boolean
  sourceStatus: ConnectionStatus
  cloudsEnabled: boolean
  cloudQuality: CloudQuality
  cloudDebugMode: CloudFieldDebugMode
  simulationPreset: SimulationPresetId
  recordedPlaybackSpeed: SourcePlaybackSpeed
  eventsPerMinute: number
  latestFlashTimestamp: string | null
  liveProviderHealth: LiveProviderHealth
  currentTime: number
  onSourceModeChange: (source: LightningSourceId) => void
  onToggleSource: () => void
  onToggleClouds: () => void
  onCloudQualityChange: (quality: CloudQuality) => void
  onCloudDebugModeChange: (mode: CloudFieldDebugMode) => void
  onPresetChange: (preset: SimulationPresetId) => void
  onRecordedPlaybackSpeedChange: (speed: SourcePlaybackSpeed) => void
  onClearEvents: () => void
  onResetView: () => void
}

export function Hud({
  strikeCount,
  sourceMode,
  sourceEnabled,
  sourceStatus,
  cloudsEnabled,
  cloudQuality,
  cloudDebugMode,
  simulationPreset,
  recordedPlaybackSpeed,
  eventsPerMinute,
  latestFlashTimestamp,
  liveProviderHealth,
  currentTime,
  onSourceModeChange,
  onToggleSource,
  onToggleClouds,
  onCloudQualityChange,
  onCloudDebugModeChange,
  onPresetChange,
  onRecordedPlaybackSpeedChange,
  onClearEvents,
  onResetView,
}: HudProps) {
  const latestFlashTime = latestFlashTimestamp ? Date.parse(latestFlashTimestamp) : Number.NaN
  const latestFlashAge = Number.isFinite(latestFlashTime)
    ? Math.max(0, (currentTime - latestFlashTime) / 1000)
    : null
  const latency = liveProviderHealth.estimatedLatencySeconds

  const formatDuration = (seconds: number | null) => {
    if (seconds === null) return 'waiting'
    if (seconds < 60) return `${Math.round(seconds)}s`
    return `${Math.floor(seconds / 60)}m ${Math.round(seconds % 60)}s`
  }

  return (
    <section className="hud" aria-live="polite">
      <div className="hud__count-row">
        <span className="hud__count">{String(strikeCount).padStart(3, '0')}</span>
        <span className="hud__label">{sourceMode === 'live' ? 'flashes' : 'events'}</span>
      </div>
      <div className={`hud__status hud__status--${sourceStatus}`}>
        <span className="hud__status-mark" aria-hidden="true" />
        <strong>{SOURCE_LABELS[sourceMode]}</strong>
        <span>{sourceStatus}</span>
      </div>
      {sourceMode === 'live' ? (
        <div className="hud__live-meta">
          <span>latest flash {formatDuration(latestFlashAge)} ago</span>
          <span>provider latency {formatDuration(latency)}</span>
          <span className="hud__info">
            <button type="button" className="hud__info-trigger" aria-describedby="glm-resolution-note">
              i
            </button>
            <span className="hud__info-tooltip" role="tooltip" id="glm-resolution-note">
              NOAA GLM locations are satellite-derived flash centroids with approximately 10 km spatial resolution, not exact ground-strike positions. Each batch uses genuine flash timestamps; the visible bolt is an artistic channel, not a measured cloud-to-ground path.
            </span>
          </span>
        </div>
      ) : (
        <div className="hud__source-meta">{eventsPerMinute} events in the last minute</div>
      )}
      <div className="simulation-controls">
        <select
          className="source-select"
          aria-label="Lightning source"
          value={sourceMode}
          onChange={(event) => onSourceModeChange(event.target.value as LightningSourceId)}
        >
          <option value="simulated">Simulated</option>
          <option value="recorded">Recorded</option>
          <option value="live">Live</option>
        </select>
        {sourceMode === 'simulated' && (
            <select
              className="preset-select"
              aria-label="Simulation preset"
              value={simulationPreset}
              onChange={(event) => onPresetChange(event.target.value as SimulationPresetId)}
            >
              <option value="quiet">{SIMULATION_PRESETS.quiet.label}</option>
              <option value="summer">{SIMULATION_PRESETS.summer.label}</option>
              <option value="outbreak">{SIMULATION_PRESETS.outbreak.label}</option>
            </select>
        )}
        {sourceMode === 'recorded' && (
          <select
            className="recorded-speed-select"
            aria-label="Recorded source playback speed"
            value={recordedPlaybackSpeed}
            onChange={(event) => (
              onRecordedPlaybackSpeedChange(Number(event.target.value) as SourcePlaybackSpeed)
            )}
          >
            <option value={0.5}>0.5x</option>
            <option value={1}>1x</option>
            <option value={2}>2x</option>
            <option value={4}>4x</option>
          </select>
        )}
            <button
              type="button"
              className={`simulation-toggle${sourceEnabled ? ' simulation-toggle--active' : ''}`}
              aria-pressed={sourceEnabled}
              onClick={onToggleSource}
            >
              source {sourceEnabled ? 'on' : 'off'}
            </button>
            <button
              type="button"
              className={`cloud-toggle${cloudsEnabled ? ' cloud-toggle--active' : ''}`}
              aria-pressed={cloudsEnabled}
              onClick={onToggleClouds}
            >
              clouds {cloudsEnabled ? 'on' : 'off'}
            </button>
            <select
              className="cloud-quality-select"
              aria-label="Cloud quality"
              value={cloudQuality}
              onChange={(event) => onCloudQualityChange(event.target.value as CloudQuality)}
            >
              {Object.entries(CLOUD_QUALITY).map(([id, option]) => (
                <option key={id} value={id}>{option.label} clouds</option>
              ))}
            </select>
            {import.meta.env.DEV && (
              <select
                className="cloud-debug-select"
                aria-label="Cloud field debug view"
                value={cloudDebugMode}
                onChange={(event) => (
                  onCloudDebugModeChange(event.target.value as CloudFieldDebugMode)
                )}
              >
                <option value="off">Cloud debug off</option>
                <option value="raw">Raw intensity field</option>
                <option value="smoothed">Smoothed field</option>
                <option value="mask">Final cloud mask</option>
              </select>
            )}
            <button type="button" className="clear-events" onClick={onClearEvents}>
              clear events
            </button>
            <button type="button" className="reset-view" onClick={onResetView}>
              reset view
            </button>
      </div>
    </section>
  )
}
