import type { ConnectionStatus, SourceDiagnostics } from '../sources/types'

interface LiveDiagnosticsProps {
  visible: boolean
  eventsPerMinute: number
  latestEventTimestamp: string | null
  latestReceiveTimestamp: number | null
  connectionStatus: ConnectionStatus
  diagnostics: SourceDiagnostics
  onToggle: () => void
}

function formatTimestamp(timestamp: string | number | null) {
  if (timestamp === null) return 'waiting'
  const date = typeof timestamp === 'number' ? new Date(timestamp) : new Date(timestamp)
  return Number.isFinite(date.getTime())
    ? date.toLocaleTimeString([], { hour12: false, fractionalSecondDigits: 3 })
    : 'unavailable'
}

function formatAge(eventTimestamp: string | null, receiveTimestamp: number | null) {
  if (!eventTimestamp || receiveTimestamp === null) return 'waiting'
  const eventTime = Date.parse(eventTimestamp)
  if (!Number.isFinite(eventTime)) return 'unavailable'
  return `${Math.max(0, (receiveTimestamp - eventTime) / 1000).toFixed(1)}s`
}

export function LiveDiagnostics({
  visible,
  eventsPerMinute,
  latestEventTimestamp,
  latestReceiveTimestamp,
  connectionStatus,
  diagnostics,
  onToggle,
}: LiveDiagnosticsProps) {
  return (
    <aside className="live-diagnostics" data-visible={visible}>
      <button
        type="button"
        className="live-diagnostics__toggle"
        aria-expanded={visible}
        onClick={onToggle}
      >
        diagnostics {visible ? 'off' : 'on'}
      </button>
      {visible && (
        <dl className="live-diagnostics__readout">
          <div><dt>flashes / 1m</dt><dd>{eventsPerMinute}</dd></div>
          <div><dt>event UTC</dt><dd>{formatTimestamp(latestEventTimestamp)}</dd></div>
          <div><dt>received</dt><dd>{formatTimestamp(latestReceiveTimestamp)}</dd></div>
          <div><dt>end-to-end age</dt><dd>{formatAge(latestEventTimestamp, latestReceiveTimestamp)}</dd></div>
          <div><dt>WebSocket</dt><dd>{connectionStatus}</dd></div>
          <div><dt>accepted</dt><dd>{diagnostics.received}</dd></div>
          <div><dt>duplicates</dt><dd>{diagnostics.duplicates}</dd></div>
          <div><dt>malformed</dt><dd>{diagnostics.malformed}</dd></div>
        </dl>
      )}
    </aside>
  )
}
