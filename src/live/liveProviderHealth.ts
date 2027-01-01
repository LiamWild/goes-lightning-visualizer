import type { ConnectionStatus } from '../sources/types'

const RECENT_MS = 60_000
const OBSERVATION_DELAY_MS = 120_000
const HEALTH_FRESHNESS_MS = 20_000
const STARTUP_GRACE_MS = 75_000
const CLOCK_SKEW_MS = 10_000

interface LiveProviderHealth {
  name: string
  status: 'starting' | 'available' | 'degraded' | 'unavailable' | 'stopped'
  estimatedLatencySeconds: number | null
  latestObservationAt: number | null
  latestFlashAt: number | null | undefined
}

export type LiveHealthCheck =
  | { kind: 'checking' }
  | { kind: 'unverified'; detail: string }
  | { kind: 'verified'; checkedAt: number; provider: LiveProviderHealth }

export const CHECKING_LIVE_HEALTH: LiveHealthCheck = { kind: 'checking' }

export function deriveHttpBaseUrl(webSocketUrl: string) {
  try {
    const url = new URL(webSocketUrl)
    if (url.protocol !== 'ws:' && url.protocol !== 'wss:') return ''
    url.protocol = url.protocol === 'wss:' ? 'https:' : 'http:'
    return url.origin
  } catch {
    return ''
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseTimestamp(value: unknown): number | null {
  const epoch = typeof value === 'string' ? Date.parse(value) : NaN
  return Number.isFinite(epoch) ? epoch : null
}

function parseObservationEnd(value: unknown): number | null {
  // GLM's file-end token uses UTC year, day of year, hhmmss, and tenths of a second.
  const match = typeof value === 'string'
    ? /_e(\d{4})(\d{3})(\d{2})(\d{2})(\d{2})(\d)_c\d+\.nc$/.exec(value)
    : null
  if (!match) return null
  const [year, day, hour, minute, second, tenth] = match.slice(1).map(Number)
  const start = Date.UTC(year, 0, 1)
  const daysInYear = (Date.UTC(year + 1, 0, 1) - start) / 86_400_000
  if (day < 1 || day > daysInYear || hour > 23 || minute > 59 || second > 59) return null
  return start + (((day - 1) * 24 + hour) * 3600 + minute * 60 + second) * 1000 + tenth * 100
}

function parseLatency(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null
}

export function parseLiveProviderHealth(value: unknown): LiveProviderHealth | null {
  if (!isRecord(value) || value.status !== 'ok' || !isRecord(value.provider)) return null
  const { provider } = value
  const { name, status } = provider
  if (typeof name !== 'string' || !name.trim()) return null
  if (status !== 'starting' && status !== 'available' && status !== 'degraded'
    && status !== 'unavailable' && status !== 'stopped') return null
  if (name === 'goes-glm' && value.mode !== 'real') return null

  const latestFlashAt = parseTimestamp(provider.mostRecentFlashTimestamp)
  return {
    name,
    status,
    estimatedLatencySeconds: parseLatency(provider.sourceLatencySeconds)
      ?? parseLatency(provider.estimatedLatencySeconds),
    latestObservationAt: parseObservationEnd(provider.latestProcessedFile),
    latestFlashAt: latestFlashAt ?? (provider.mostRecentFlashTimestamp === null ? null : undefined),
  }
}

export async function requestLiveHealth(
  url: string,
  signal: AbortSignal,
  fetcher: typeof fetch = fetch,
): Promise<LiveHealthCheck> {
  try {
    const response = await fetcher(url, { cache: 'no-store', signal })
    if (!response.ok) return { kind: 'unverified', detail: `Health endpoint returned HTTP ${response.status}` }
    const provider = parseLiveProviderHealth(await response.json().catch(() => null))
    return provider
      ? { kind: 'verified', checkedAt: Date.now(), provider }
      : { kind: 'unverified', detail: 'Expected NOAA health data' }
  } catch {
    return { kind: 'unverified', detail: signal.aborted ? 'Health request timed out' : 'Health endpoint could not be reached' }
  }
}

interface LiveStatusInput {
  configured: boolean
  connection: ConnectionStatus
  connectedAt: number | null
  startedAt: number
  health: LiveHealthCheck
  latestFlashTimestamp: string | null
  latestReceiveTimestamp: number | null
  now: number
}

export function describeLiveFeed({
  configured, connection, connectedAt, startedAt, health,
  latestFlashTimestamp, latestReceiveTimestamp, now,
}: LiveStatusInput) {
  if (!configured) return 'NOAA feed offline · Live endpoint unavailable'
  if (connection === 'offline') return 'NOAA feed offline'
  if (connection !== 'connected') {
    if (connectedAt !== null) return 'Connection lost · Reconnecting to NOAA…'
    if (now - startedAt >= STARTUP_GRACE_MS) return 'Unable to connect to NOAA · Retrying…'
    return connection === 'connecting' ? 'Connecting to NOAA…' : 'Starting lightning service · Retrying…'
  }

  // Health from before the current socket session cannot establish current availability.
  const provider = health.kind === 'verified' && connectedAt !== null
    && health.checkedAt >= connectedAt && now - health.checkedAt <= HEALTH_FRESHNESS_MS
    ? health.provider
    : null
  if (provider && provider.name !== 'goes-glm') return 'NOAA source unavailable on this server'
  if (provider?.status === 'degraded') return 'NOAA observations delayed'
  if (provider?.status === 'unavailable' || provider?.status === 'stopped') {
    return 'Connected · NOAA data temporarily unavailable'
  }

  const flashAt = parseTimestamp(latestFlashTimestamp)
  const recentPacket = connectedAt !== null && latestReceiveTimestamp !== null
    && latestReceiveTimestamp >= connectedAt && now - latestReceiveTimestamp <= RECENT_MS
    && flashAt !== null && flashAt <= now + CLOCK_SKEW_MS
  if (recentPacket) {
    return now - flashAt > OBSERVATION_DELAY_MS ? 'NOAA observations delayed' : 'Receiving NOAA lightning'
  }
  if (!provider) {
    return health.kind === 'checking'
      ? 'Connected · Checking NOAA data…'
      : 'Connected · NOAA data status unverified'
  }
  if (provider.status === 'starting') return 'Connected · NOAA data is initializing…'

  const observationAt = provider.latestObservationAt
  if (observationAt === null || observationAt > now + CLOCK_SKEW_MS) {
    return 'Connected · Waiting for NOAA observations…'
  }
  if (now - observationAt > OBSERVATION_DELAY_MS) return 'NOAA observations delayed'
  if (provider.latestFlashAt === undefined || (provider.latestFlashAt !== null
    && provider.latestFlashAt >= observationAt - RECENT_MS)) {
    return 'Connected · Waiting for live lightning events…'
  }
  return 'No lightning detected in the latest NOAA observations'
}
