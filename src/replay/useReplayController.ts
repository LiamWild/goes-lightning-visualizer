import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { VISUAL_CONFIG } from '../config/visualConfig'
import type { LightningEvent, Point3, StormCellVisualState } from '../types/lightning'
import { REPLAY_CONFIG, type PlaybackSpeed } from './replayConfig'
import type { ReplayMode, StormCellFrame } from './types'

function lowerBound(events: LightningEvent[], time: number) {
  let low = 0
  let high = events.length

  while (low < high) {
    const middle = Math.floor((low + high) / 2)
    if (events[middle].createdAt < time) low = middle + 1
    else high = middle
  }

  return low
}

function eventsInWindow(events: LightningEvent[], startTime: number, endTime: number) {
  return events.slice(lowerBound(events, startTime), lowerBound(events, endTime + 0.001))
}

function cellsAtTime(frames: StormCellFrame[], time: number) {
  let low = 0
  let high = frames.length

  while (low < high) {
    const middle = Math.floor((low + high) / 2)
    if (frames[middle].capturedAt <= time) low = middle + 1
    else high = middle
  }

  return low === 0 ? [] : frames[low - 1].cells
}

function cloneCells(cells: StormCellVisualState[]) {
  return cells.map((cell) => ({
    ...cell,
    position: [...cell.position] as Point3,
  }))
}

function mergeReplayEvents(archived: LightningEvent[], buffered: LightningEvent[]) {
  const archivedIds = new Set(archived.map((event) => event.id))
  return [
    ...archived,
    ...buffered.filter((event) => !archivedIds.has(event.id)),
  ].sort((left, right) => left.createdAt - right.createdAt || left.id.localeCompare(right.id))
}

function mergeSortedBufferedEvents(
  current: LightningEvent[],
  incoming: LightningEvent[],
) {
  if (current.length === 0) return incoming
  if (incoming.length === 0) return current
  incoming.sort((left, right) => left.createdAt - right.createdAt || left.id.localeCompare(right.id))
  if (current[current.length - 1].createdAt <= incoming[0].createdAt) {
    return [...current, ...incoming]
  }

  const merged: LightningEvent[] = []
  let currentIndex = 0
  let incomingIndex = 0
  while (currentIndex < current.length && incomingIndex < incoming.length) {
    const currentEvent = current[currentIndex]
    const incomingEvent = incoming[incomingIndex]
    if (
      currentEvent.createdAt < incomingEvent.createdAt
      || (currentEvent.createdAt === incomingEvent.createdAt && currentEvent.id <= incomingEvent.id)
    ) {
      merged.push(currentEvent)
      currentIndex += 1
    } else {
      merged.push(incomingEvent)
      incomingIndex += 1
    }
  }
  return [
    ...merged,
    ...current.slice(currentIndex),
    ...incoming.slice(incomingIndex),
  ]
}

export function useReplayController(
  liveCells: StormCellVisualState[],
  archivedEvents: LightningEvent[] = [],
  archiveOldestEpoch: number | null = null,
  clockOriginMs = Date.now() - performance.now(),
) {
  const [bufferedEvents, setBufferedEvents] = useState<LightningEvent[]>([])
  const [mode, setMode] = useState<ReplayMode>('live')
  const [playbackSpeed, setPlaybackSpeed] = useState<PlaybackSpeed>(1)
  const [replayTime, setReplayTime] = useState(() => performance.now())
  const [liveNow, setLiveNow] = useState(() => performance.now())
  const replayTimeRef = useRef(replayTime)
  const pendingEvents = useRef<LightningEvent[]>([])
  const pendingFlushFrame = useRef<number | null>(null)
  const cellFrames = useRef<StormCellFrame[]>([])
  const lastCellSnapshotAt = useRef(Number.NEGATIVE_INFINITY)
  const historyStartedAt = useRef<number | null>(null)

  const recordEvent = useCallback((event: LightningEvent) => {
    if (historyStartedAt.current === null) historyStartedAt.current = event.createdAt
    pendingEvents.current.push(event)
    if (pendingFlushFrame.current !== null) return
    pendingFlushFrame.current = window.requestAnimationFrame(() => {
      pendingFlushFrame.current = null
      const batch = pendingEvents.current
      pendingEvents.current = []
      setBufferedEvents((current) => mergeSortedBufferedEvents(current, batch))
    })
  }, [])

  useEffect(() => () => {
    if (pendingFlushFrame.current !== null) {
      window.cancelAnimationFrame(pendingFlushFrame.current)
    }
  }, [])

  useEffect(() => {
    const timer = window.setInterval(() => {
      const now = performance.now()
      const cutoff = now - REPLAY_CONFIG.retentionMs

      setLiveNow(now)
      setBufferedEvents((current) => {
        const firstRetainedIndex = lowerBound(current, cutoff)
        const retained = firstRetainedIndex === 0 ? current : current.slice(firstRetainedIndex)
        historyStartedAt.current = retained[0]?.createdAt ?? null
        return retained
      })

      const frames = cellFrames.current
      let firstRetainedFrame = 0
      while (
        firstRetainedFrame < frames.length
        && frames[firstRetainedFrame].capturedAt < cutoff
      ) {
        firstRetainedFrame += 1
      }
      if (firstRetainedFrame > 0) cellFrames.current = frames.slice(firstRetainedFrame)
    }, REPLAY_CONFIG.liveClockIntervalMs)

    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    const now = performance.now()
    const shouldCapture = now - lastCellSnapshotAt.current
      >= REPLAY_CONFIG.cellSnapshotIntervalMs
    const cellsCleared = liveCells.length === 0

    if (!shouldCapture && !cellsCleared) return

    cellFrames.current.push({
      capturedAt: now,
      cells: cloneCells(liveCells),
    })
    if (liveCells.length > 0 && historyStartedAt.current === null) {
      historyStartedAt.current = now
    }
    lastCellSnapshotAt.current = now
  }, [liveCells])

  useEffect(() => {
    if (mode !== 'playing' && mode !== 'catching-up') return

    let animationFrame = 0
    let previousFrameAt = performance.now()
    const transitionStartedAt = previousFrameAt
    const transitionFrom = replayTimeRef.current

    const tick = () => {
      const now = performance.now()

      if (mode === 'playing') {
        const nextTime = replayTimeRef.current
          + (now - previousFrameAt) * playbackSpeed

        if (nextTime >= now) {
          replayTimeRef.current = now
          setReplayTime(now)
          setMode('live')
          return
        }

        replayTimeRef.current = nextTime
        setReplayTime(nextTime)
      } else {
        const progress = Math.min(
          (now - transitionStartedAt) / REPLAY_CONFIG.liveTransitionMs,
          1,
        )
        const easedProgress = 1 - (1 - progress) ** 3
        const nextTime = transitionFrom + (now - transitionFrom) * easedProgress

        replayTimeRef.current = nextTime
        setReplayTime(nextTime)

        if (progress >= 1) {
          setMode('live')
          return
        }
      }

      previousFrameAt = now
      animationFrame = window.requestAnimationFrame(tick)
    }

    animationFrame = window.requestAnimationFrame(tick)
    return () => window.cancelAnimationFrame(animationFrame)
  }, [mode, playbackSpeed])

  const scrubTo = useCallback((time: number) => {
    const now = performance.now()
    const retainedMinimum = now - REPLAY_CONFIG.archiveRetentionMs
    const archiveMinimum = archiveOldestEpoch === null
      ? null
      : archiveOldestEpoch - clockOriginMs
    const availableStarts = [historyStartedAt.current, archiveMinimum]
      .filter((value): value is number => value !== null)
    const availableMinimum = Math.max(
      retainedMinimum,
      availableStarts.length > 0 ? Math.min(...availableStarts) : now,
    )
    const nextTime = Math.min(now, Math.max(availableMinimum, time))

    replayTimeRef.current = nextTime
    setReplayTime(nextTime)
    setMode('paused')
  }, [archiveOldestEpoch, clockOriginMs])

  const togglePlayback = useCallback(() => {
    if (mode === 'live') {
      const now = performance.now()
      replayTimeRef.current = now
      setReplayTime(now)
      setMode('paused')
      return
    }

    if (mode === 'playing') {
      setMode('paused')
      return
    }

    if (mode !== 'catching-up') setMode('playing')
  }, [mode])

  const returnToLive = useCallback(() => {
    if (mode !== 'live' && mode !== 'catching-up') setMode('catching-up')
  }, [mode])

  const clearHistory = useCallback(() => {
    const now = performance.now()
    pendingEvents.current = []
    if (pendingFlushFrame.current !== null) {
      window.cancelAnimationFrame(pendingFlushFrame.current)
      pendingFlushFrame.current = null
    }
    setBufferedEvents([])
    cellFrames.current = []
    lastCellSnapshotAt.current = Number.NEGATIVE_INFINITY
    historyStartedAt.current = null
    replayTimeRef.current = now
    setReplayTime(now)
    setMode('live')
  }, [])

  const newestEventTime = bufferedEvents[bufferedEvents.length - 1]?.createdAt ?? liveNow
  const sampleTime = mode === 'live' ? Math.max(liveNow, newestEventTime) : replayTime
  const replayEvents = useMemo(
    () => mergeReplayEvents(archivedEvents, bufferedEvents),
    [archivedEvents, bufferedEvents],
  )
  const sampledEvents = mode === 'live' ? bufferedEvents : replayEvents
  const archiveMinimum = archiveOldestEpoch === null
    ? null
    : archiveOldestEpoch - clockOriginMs
  const availableStarts = [historyStartedAt.current, archiveMinimum]
    .filter((value): value is number => value !== null)
  const timelineMinimum = Math.min(
    liveNow,
    Math.max(
      liveNow - REPLAY_CONFIG.archiveRetentionMs,
      availableStarts.length > 0 ? Math.min(...availableStarts) : liveNow,
    ),
  )
  const displayEvents = useMemo(() => eventsInWindow(
    sampledEvents,
    sampleTime - VISUAL_CONFIG.strike.activityRetentionMs,
    sampleTime,
  ), [sampleTime, sampledEvents])
  const countyEvents = useMemo(() => eventsInWindow(
    sampledEvents,
    sampleTime - 60 * 60_000,
    sampleTime,
  ), [sampleTime, sampledEvents])
  const displayCells = useMemo(() => (
    mode === 'live' ? liveCells : cellsAtTime(cellFrames.current, replayTime)
  ), [liveCells, mode, replayTime])

  return {
    mode,
    playbackSpeed,
    bufferedEvents,
    countyEvents,
    displayEvents,
    displayCells,
    sceneTime: mode === 'live' ? null : replayTime,
    timelineTime: sampleTime,
    timelineMinimum,
    timelineMaximum: liveNow,
    timelineEpochTime: clockOriginMs + sampleTime,
    recordEvent,
    scrubTo,
    togglePlayback,
    returnToLive,
    setPlaybackSpeed,
    clearHistory,
  }
}
