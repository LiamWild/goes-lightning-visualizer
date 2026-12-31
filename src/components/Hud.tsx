import type { LiveProviderHealth } from '../live/liveProviderHealth'
import type { ReplayMode } from '../replay/types'
import type { ConnectionStatus, SourceDiagnostics } from '../sources/types'
import type { LightningSourceId } from '../types/lightning'
import { LiveDiagnostics } from './LiveDiagnostics'

interface HudProps {
  sourceMode: LightningSourceId
  sourceStatus: ConnectionStatus
  replayMode: ReplayMode
  archiveLoading: boolean
  archiveUnavailable: boolean
  replayHasEvents: boolean
  eventsPerMinute: number
  latestFlashTimestamp: string | null
  latestReceiveTimestamp: number | null
  liveProviderHealth: LiveProviderHealth
  diagnostics: SourceDiagnostics
  onSourceModeChange: (source: LightningSourceId) => void
}

function viewStatus({
  sourceMode, sourceStatus, replayMode, archiveLoading, archiveUnavailable, replayHasEvents,
  eventsPerMinute, liveProviderHealth,
}: HudProps) {
  if (replayMode === 'catching-up') return 'Returning to the latest data…'
  if (replayMode === 'paused' || replayMode === 'playing') {
    if (archiveLoading) return 'Loading historical lightning…'
    if (archiveUnavailable) return 'NOAA archive unavailable · Move the timeline to retry'
    const label = sourceMode === 'live' ? 'NOAA replay' : 'Demo replay'
    return replayHasEvents ? label : `${label} · No lightning in the preceding hour`
  }
  if (sourceMode !== 'live') {
    if (sourceStatus === 'offline') return 'Demo data unavailable'
    if (sourceStatus !== 'connected') return 'Loading demo data…'
    return sourceMode === 'simulated' ? 'Simulated lightning over Florida' : 'Sample lightning over Florida'
  }
  if (sourceStatus === 'connecting') return 'Connecting to NOAA…'
  if (sourceStatus === 'reconnecting') return 'NOAA feed offline · Reconnecting…'
  if (sourceStatus === 'offline' || liveProviderHealth.status === 'unavailable'
    || (liveProviderHealth.name && liveProviderHealth.name !== 'goes-glm')) return 'NOAA feed offline'
  if (liveProviderHealth.status === 'degraded') return 'NOAA feed delayed'
  if (eventsPerMinute > 0) return 'Receiving NOAA lightning'
  if (liveProviderHealth.status === 'starting' || liveProviderHealth.status === null) {
    return 'Waiting for NOAA observations…'
  }
  return 'No lightning received in the last minute'
}

export function Hud(props: HudProps) {
  const { sourceMode, sourceStatus, replayMode, eventsPerMinute, latestFlashTimestamp,
    latestReceiveTimestamp, liveProviderHealth, diagnostics, onSourceModeChange } = props
  const isLive = sourceMode === 'live'

  return (
    <header className="weather-header">
      <h1>Lightning Visualizer</h1>
      <div className="weather-header__controls">
        <select
          aria-label="Lightning data source"
          value={sourceMode}
          onChange={(event) => onSourceModeChange(event.target.value as LightningSourceId)}
        >
          <option value="live">Live NOAA</option>
          <option value="simulated">Demo</option>
          <option value="recorded">Demo · Sample replay</option>
        </select>
        <details className="weather-info">
          <summary>Data info</summary>
          <div className="weather-info__body">
            <p>NOAA GOES GLM detects lightning from orbit. Locations represent satellite flash centroids, and the 3D bolts illustrate activity.</p>
            <p>Use the timeline to replay available observations. Demo and sample activity cover Florida.</p>
            {isLive && (
              <LiveDiagnostics
                latestEventTimestamp={latestFlashTimestamp}
                latestReceiveTimestamp={latestReceiveTimestamp}
                connectionStatus={sourceStatus}
                providerLatency={liveProviderHealth.estimatedLatencySeconds}
                diagnostics={diagnostics}
              />
            )}
          </div>
        </details>
      </div>
      <p className="weather-status" role="status">{viewStatus(props)}</p>
      {isLive && replayMode === 'live' && sourceStatus === 'connected' && eventsPerMinute > 0 && (
        <p className="weather-rate">{eventsPerMinute.toLocaleString()} flashes received in the last minute</p>
      )}
    </header>
  )
}
