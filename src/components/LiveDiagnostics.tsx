import type { ConnectionStatus, SourceDiagnostics } from '../sources/types'

interface LiveDiagnosticsProps {
  latestEventTimestamp: string | null
  latestReceiveTimestamp: number | null
  connectionStatus: ConnectionStatus
  providerLatency: number | null
  healthCheck: string
  diagnostics: SourceDiagnostics
}

function formatTimestamp(timestamp: string | number | null) {
  if (timestamp === null) return 'Waiting'
  const date = new Date(timestamp)
  return Number.isFinite(date.getTime())
    ? date.toLocaleTimeString([], { timeZone: 'UTC', hour12: false, fractionalSecondDigits: 3 })
    : 'Unavailable'
}

function formatAge(eventTimestamp: string | null, receiveTimestamp: number | null) {
  if (!eventTimestamp || receiveTimestamp === null) return 'Waiting'
  const eventTime = Date.parse(eventTimestamp)
  if (!Number.isFinite(eventTime)) return 'Unavailable'
  return `${Math.max(0, (receiveTimestamp - eventTime) / 1000).toFixed(1)}s`
}

export function LiveDiagnostics({
  latestEventTimestamp,
  latestReceiveTimestamp,
  connectionStatus,
  providerLatency,
  healthCheck,
  diagnostics,
}: LiveDiagnosticsProps) {
  return (
    <details className="live-diagnostics">
      <summary>Connection diagnostics</summary>
      <dl className="live-diagnostics__readout">
        <div><dt>Latest flash (UTC)</dt><dd>{formatTimestamp(latestEventTimestamp)}</dd></div>
        <div><dt>Received (UTC)</dt><dd>{formatTimestamp(latestReceiveTimestamp)}</dd></div>
        <div><dt>End-to-end delay</dt><dd>{formatAge(latestEventTimestamp, latestReceiveTimestamp)}</dd></div>
        <div><dt>Provider delay</dt><dd>{providerLatency === null ? 'Waiting' : `${Math.round(providerLatency)}s`}</dd></div>
        <div><dt>Health check</dt><dd>{healthCheck}</dd></div>
        <div><dt>WebSocket</dt><dd>{connectionStatus}</dd></div>
        <div><dt>Accepted</dt><dd>{diagnostics.received}</dd></div>
        <div><dt>Duplicates</dt><dd>{diagnostics.duplicates}</dd></div>
        <div><dt>Malformed</dt><dd>{diagnostics.malformed}</dd></div>
      </dl>
    </details>
  )
}
