export interface LiveProviderHealth {
  name: string | null
  status: string | null
  estimatedLatencySeconds: number | null
  mostRecentFlashTimestamp: string | null
}

interface HealthPayload {
  provider?: {
    name?: unknown
    status?: unknown
    estimatedLatencySeconds?: unknown
    sourceLatencySeconds?: unknown
    mostRecentFlashTimestamp?: unknown
  }
}

export const EMPTY_LIVE_PROVIDER_HEALTH: LiveProviderHealth = {
  name: null,
  status: null,
  estimatedLatencySeconds: null,
  mostRecentFlashTimestamp: null,
}

export function deriveHealthUrl(webSocketUrl: string) {
  const baseUrl = deriveHttpBaseUrl(webSocketUrl)
  return baseUrl ? `${baseUrl}/health` : ''
}

export function deriveHttpBaseUrl(webSocketUrl: string) {
  if (!webSocketUrl.trim()) return ''
  try {
    const url = new URL(webSocketUrl)
    url.protocol = url.protocol === 'wss:' ? 'https:' : 'http:'
    url.pathname = ''
    url.search = ''
    url.hash = ''
    return url.toString().replace(/\/$/, '')
  } catch {
    return ''
  }
}

export function parseLiveProviderHealth(value: unknown): LiveProviderHealth | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  const provider = (value as HealthPayload).provider
  if (!provider || typeof provider !== 'object') return null

  const latency = typeof provider.sourceLatencySeconds === 'number'
    ? provider.sourceLatencySeconds
    : provider.estimatedLatencySeconds

  return {
    name: typeof provider.name === 'string' ? provider.name : null,
    status: typeof provider.status === 'string' ? provider.status : null,
    estimatedLatencySeconds: typeof latency === 'number' && Number.isFinite(latency)
      ? Math.max(0, latency)
      : null,
    mostRecentFlashTimestamp: typeof provider.mostRecentFlashTimestamp === 'string'
      && Number.isFinite(Date.parse(provider.mostRecentFlashTimestamp))
      ? provider.mostRecentFlashTimestamp
      : null,
  }
}
