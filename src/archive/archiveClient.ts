import { REPLAY_CONFIG } from '../replay/replayConfig'
import {
  normalizeLightningEvent,
  parseExternalLightningEvent,
} from '../sources/normalizeLightningEvent'
import type { LightningEvent } from '../types/lightning'

export interface ArchiveRange {
  oldest: string | null
  newest: string | null
  count: number
}

interface ArchiveEventsPayload {
  events?: unknown
  truncated?: unknown
}

function isArchiveRange(value: unknown): value is ArchiveRange {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const candidate = value as Record<string, unknown>
  const validTimestamp = (timestamp: unknown) => (
    timestamp === null
    || (typeof timestamp === 'string' && Number.isFinite(Date.parse(timestamp)))
  )
  return validTimestamp(candidate.oldest)
    && validTimestamp(candidate.newest)
    && typeof candidate.count === 'number'
    && Number.isFinite(candidate.count)
}

export async function fetchArchiveRange(baseUrl: string, signal?: AbortSignal) {
  const response = await fetch(`${baseUrl}/archive/range`, { cache: 'no-store', signal })
  if (!response.ok) throw new Error(`Archive range request failed: ${response.status}`)
  const payload: unknown = await response.json()
  if (!isArchiveRange(payload)) throw new Error('Archive range response was malformed')
  return payload
}

export async function fetchArchiveEvents(
  baseUrl: string,
  targetEpochTime: number,
  clockOriginMs: number,
  signal?: AbortSignal,
) {
  const now = Date.now()
  const start = Math.max(
    now - REPLAY_CONFIG.archiveRetentionMs,
    targetEpochTime - REPLAY_CONFIG.archiveHistoryWindowMs,
  )
  const end = Math.min(now, targetEpochTime + REPLAY_CONFIG.archivePrefetchMs)
  const parameters = new URLSearchParams({
    start: new Date(start).toISOString(),
    end: new Date(Math.max(start + 1, end)).toISOString(),
  })
  const response = await fetch(`${baseUrl}/archive/events?${parameters}`, {
    cache: 'no-store',
    signal,
  })
  if (!response.ok) throw new Error(`Archive events request failed: ${response.status}`)
  const payload = await response.json() as ArchiveEventsPayload
  if (!Array.isArray(payload.events)) throw new Error('Archive events response was malformed')

  const seen = new Set<string>()
  const events: LightningEvent[] = []
  payload.events.forEach((value) => {
    const parsed = parseExternalLightningEvent(value)
    if (!parsed || seen.has(parsed.id)) return
    seen.add(parsed.id)
    events.push(normalizeLightningEvent(
      parsed,
      'live',
      Date.parse(parsed.timestamp) - clockOriginMs,
    ))
  })

  return {
    events,
    start,
    end,
    truncated: payload.truncated === true,
  }
}
