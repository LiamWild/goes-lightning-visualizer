import { useCallback, useEffect, useRef, useState } from 'react'
import type { LightningEvent } from '../types/lightning'
import {
  fetchArchiveEvents,
  fetchArchiveRange,
  type ArchiveRange,
} from './archiveClient'

interface LoadedWindow {
  start: number
  end: number
}

const EMPTY_RANGE: ArchiveRange = { oldest: null, newest: null, count: 0 }
const REQUIRED_HISTORY_MS = 60 * 60_000
const REQUIRED_AHEAD_MS = 2 * 60_000

export function useLiveArchive(enabled: boolean, baseUrl: string, clockOriginMs: number) {
  const [range, setRange] = useState<ArchiveRange>(EMPTY_RANGE)
  const [events, setEvents] = useState<LightningEvent[]>([])
  const [loading, setLoading] = useState(false)
  const [windowUnavailable, setWindowUnavailable] = useState(false)
  const loadedWindow = useRef<LoadedWindow | null>(null)
  const eventsRequest = useRef<AbortController | null>(null)
  const requestedTarget = useRef<number | null>(null)

  useEffect(() => {
    if (!enabled || !baseUrl) {
      eventsRequest.current?.abort()
      eventsRequest.current = null
      loadedWindow.current = null
      requestedTarget.current = null
      setRange(EMPTY_RANGE)
      setEvents([])
      setLoading(false)
      setWindowUnavailable(false)
      return
    }

    let cancelled = false
    const controller = new AbortController()
    const refresh = async () => {
      try {
        const nextRange = await fetchArchiveRange(baseUrl, controller.signal)
        if (!cancelled) setRange(nextRange)
      } catch (error) {
        if (!cancelled && !(error instanceof DOMException && error.name === 'AbortError')) {
          console.warn('Unable to load lightning archive range.', error)
        }
      }
    }

    void refresh()
    const timer = window.setInterval(() => { void refresh() }, 60_000)
    return () => {
      cancelled = true
      controller.abort()
      window.clearInterval(timer)
    }
  }, [baseUrl, enabled])

  const ensureWindow = useCallback(async (targetEpochTime: number) => {
    if (!enabled || !baseUrl) return
    const current = loadedWindow.current
    const requiredStart = targetEpochTime - REQUIRED_HISTORY_MS
    const requiredEnd = Math.min(Date.now(), targetEpochTime + REQUIRED_AHEAD_MS)
    if (current && current.start <= requiredStart && current.end >= requiredEnd) {
      setWindowUnavailable(false)
      return
    }
    if (
      eventsRequest.current
      && requestedTarget.current !== null
      && Math.abs(requestedTarget.current - targetEpochTime) < REQUIRED_AHEAD_MS
    ) return

    eventsRequest.current?.abort()
    const controller = new AbortController()
    eventsRequest.current = controller
    requestedTarget.current = targetEpochTime
    setLoading(true)
    setWindowUnavailable(false)
    try {
      const result = await fetchArchiveEvents(
        baseUrl,
        targetEpochTime,
        clockOriginMs,
        controller.signal,
      )
      if (eventsRequest.current !== controller) return
      loadedWindow.current = { start: result.start, end: result.end }
      setEvents(result.events)
      if (result.truncated) {
        console.warn('Lightning archive replay window reached the configured query limit.')
      }
    } catch (error) {
      if (eventsRequest.current === controller
        && !(error instanceof DOMException && error.name === 'AbortError')) {
        setWindowUnavailable(true)
        console.warn('Unable to load archived lightning events.', error)
      }
    } finally {
      if (eventsRequest.current === controller) {
        eventsRequest.current = null
        requestedTarget.current = null
        setLoading(false)
      }
    }
  }, [baseUrl, clockOriginMs, enabled])

  useEffect(() => () => eventsRequest.current?.abort(), [])

  return { range, events, loading, windowUnavailable, ensureWindow }
}
