import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { rankCountyActivity, type CountyMetric, type CountyWindow } from './counties/countyAggregation'
import { useCountyActivity } from './counties/useCountyActivity'
import { CountyRanking } from './components/CountyRanking'
import type { CountySelection } from './components/CountyLayer'
import { Hud } from './components/Hud'
import { LiveDiagnostics } from './components/LiveDiagnostics'
import { ReplayTimeline } from './components/ReplayTimeline'
import { StormRegionRanking } from './components/StormRegionRanking'
import { WeatherScene } from './components/WeatherScene'
import { DEFAULT_SIMULATION_PRESET } from './config/simulationConfig'
import { useLiveArchive } from './archive/useLiveArchive'
import { deriveLiveCloudCells } from './live/deriveLiveCloudCells'
import { useGOESCloudField } from './live/useGOESCloudField'
import { useLiveStormClusters } from './live/useLiveStormClusters'
import {
  deriveHealthUrl,
  deriveHttpBaseUrl,
  EMPTY_LIVE_PROVIDER_HEALTH,
  parseLiveProviderHealth,
  type LiveProviderHealth,
} from './live/liveProviderHealth'
import { useReplayController } from './replay/useReplayController'
import type { SourcePlaybackSpeed } from './sources/RecordedLightningSource'
import {
  supportsDiagnostics,
  supportsStormCells,
  type ConnectionStatus,
  type LightningSource,
  type SourceDiagnostics,
} from './sources/types'
import type { SimulationPresetId } from './simulation/types'
import type { CountyFeatureCollection, FloridaFeatureCollection } from './types/geo'
import type {
  LightningEvent,
  LightningSourceId,
  Point3,
  StormCellVisualState,
} from './types/lightning'
import { scenePositionToGeo } from './utils/floridaGeometry'
import './App.css'

const EVENT_RATE_WINDOW_MS = 60_000
const RECORDED_SOURCE_URL = '/data/recorded-lightning.sample.json'
const LIVE_SOURCE_URL = import.meta.env.VITE_LIGHTNING_WS_URL ?? ''
const LIVE_HEALTH_URL = import.meta.env.VITE_LIGHTNING_HEALTH_URL
  ?? deriveHealthUrl(LIVE_SOURCE_URL)
const LIVE_API_BASE_URL = (
  import.meta.env.VITE_LIGHTNING_API_URL
  ?? deriveHttpBaseUrl(LIVE_SOURCE_URL)
).replace(/\/$/, '')
const EMPTY_SOURCE_DIAGNOSTICS: SourceDiagnostics = { received: 0, duplicates: 0, malformed: 0 }

function App() {
  const [strikeCount, setStrikeCount] = useState(0)
  const [sourceMode, setSourceMode] = useState<LightningSourceId>('simulated')
  const [sourceEnabled, setSourceEnabled] = useState(false)
  const [sourceStatus, setSourceStatus] = useState<ConnectionStatus>('offline')
  const [cloudsEnabled, setCloudsEnabled] = useState(true)
  const [stormCells, setStormCells] = useState<StormCellVisualState[]>([])
  const [simulationPreset, setSimulationPreset] = useState<SimulationPresetId>(DEFAULT_SIMULATION_PRESET)
  const [recordedPlaybackSpeed, setRecordedPlaybackSpeed] = useState<SourcePlaybackSpeed>(1)
  const [eventsPerMinute, setEventsPerMinute] = useState(0)
  const [currentTime, setCurrentTime] = useState(() => Date.now())
  const [latestFlashTimestamp, setLatestFlashTimestamp] = useState<string | null>(null)
  const [latestReceiveTimestamp, setLatestReceiveTimestamp] = useState<number | null>(null)
  const [liveProviderHealth, setLiveProviderHealth] = useState<LiveProviderHealth>(
    EMPTY_LIVE_PROVIDER_HEALTH,
  )
  const [sourceDiagnostics, setSourceDiagnostics] = useState<SourceDiagnostics>(
    EMPTY_SOURCE_DIAGNOSTICS,
  )
  const [diagnosticsVisible, setDiagnosticsVisible] = useState(false)
  const [resetViewRequest, setResetViewRequest] = useState(0)
  const [floridaBoundary, setFloridaBoundary] = useState<FloridaFeatureCollection | null>(null)
  const [countyBoundaries, setCountyBoundaries] = useState<CountyFeatureCollection | null>(null)
  const [countyWindow, setCountyWindow] = useState<CountyWindow>(5)
  const [countyMetric, setCountyMetric] = useState<CountyMetric>('total')
  const [countySelection, setCountySelection] = useState<CountySelection | null>(null)
  const nextEventId = useRef(1)
  const recentEventTimes = useRef<number[]>([])
  const clockOriginMs = useRef(Date.now() - performance.now()).current
  const archiveEnabled = sourceMode === 'live' && sourceEnabled
  const liveCloudField = useGOESCloudField(archiveEnabled, LIVE_API_BASE_URL)
  const liveStormClusters = useLiveStormClusters(archiveEnabled, LIVE_API_BASE_URL)
  const sourceStormCells = sourceMode === 'live' ? liveStormClusters : stormCells
  const {
    range: archiveRange,
    events: archivedEvents,
    loading: archiveLoading,
    ensureWindow: ensureArchiveWindow,
  } = useLiveArchive(archiveEnabled, LIVE_API_BASE_URL, clockOriginMs)
  const archiveOldestEpoch = archiveRange.oldest ? Date.parse(archiveRange.oldest) : null
  const {
    mode: replayMode,
    playbackSpeed,
    countyEvents,
    displayEvents,
    displayCells,
    sceneTime,
    timelineTime,
    timelineMinimum,
    timelineMaximum,
    timelineEpochTime,
    recordEvent,
    scrubTo,
    togglePlayback,
    returnToLive,
    setPlaybackSpeed,
    clearHistory,
  } = useReplayController(
    sourceStormCells,
    archivedEvents,
    archiveOldestEpoch,
    clockOriginMs,
  )
  const countyActivity = useCountyActivity(countyBoundaries, countyEvents, timelineTime)
  const countyRanking = useMemo(() => (
    rankCountyActivity(countyActivity, countyWindow, countyMetric)
  ), [countyActivity, countyMetric, countyWindow])
  const observedCloudCells = useMemo(() => (
    sourceMode !== 'recorded' && displayCells.length > 0
      ? displayCells
      : deriveLiveCloudCells(displayEvents, sceneTime ?? performance.now())
  ), [displayCells, displayEvents, sceneTime, sourceMode])

  useEffect(() => {
    if (!archiveEnabled || replayMode === 'live' || replayMode === 'catching-up') return
    void ensureArchiveWindow(timelineEpochTime)
  }, [archiveEnabled, ensureArchiveWindow, replayMode, timelineEpochTime])

  useEffect(() => {
    let active = true

    fetch('/data/florida.geo.json')
      .then((response) => {
        if (!response.ok) throw new Error(`Florida boundary request failed: ${response.status}`)
        return response.json() as Promise<FloridaFeatureCollection>
      })
      .then((boundary) => {
        if (active) setFloridaBoundary(boundary)
      })
      .catch((error: unknown) => console.error(error))

    return () => { active = false }
  }, [])

  useEffect(() => {
    let active = true

    fetch('/data/florida-counties.geo.json')
      .then((response) => {
        if (!response.ok) throw new Error(`Florida county request failed: ${response.status}`)
        return response.json() as Promise<CountyFeatureCollection>
      })
      .then((counties) => {
        if (active) setCountyBoundaries(counties)
      })
      .catch((error: unknown) => console.error(error))

    return () => { active = false }
  }, [])

  const receiveStrike = useCallback((event: LightningEvent) => {
    const now = performance.now()
    recentEventTimes.current = [
      ...recentEventTimes.current.filter((time) => time > now - EVENT_RATE_WINDOW_MS),
      now,
    ]
    setEventsPerMinute(recentEventTimes.current.length)
    recordEvent(event)
    setStrikeCount((current) => current + 1)
    if (event.source === 'live') {
      setLatestFlashTimestamp(event.timestamp)
      setLatestReceiveTimestamp(Date.now())
    }
  }, [recordEvent])

  const createManualStrike = useCallback((position: Point3) => {
    const [longitude, latitude] = scenePositionToGeo(position)

    receiveStrike({
      id: `manual-${nextEventId.current}`,
      timestamp: new Date().toISOString(),
      latitude,
      longitude,
      source: 'manual',
      position,
      createdAt: performance.now(),
      intensity: 1,
    })
    nextEventId.current += 1
  }, [receiveStrike])

  useEffect(() => {
    const cleanupTimer = window.setInterval(() => {
      const now = performance.now()
      const rateCutoff = now - EVENT_RATE_WINDOW_MS

      recentEventTimes.current = recentEventTimes.current.filter((time) => time > rateCutoff)
      setEventsPerMinute(recentEventTimes.current.length)
      setCurrentTime(Date.now())
    }, 500)

    return () => window.clearInterval(cleanupTimer)
  }, [])

  useEffect(() => {
    if (sourceMode !== 'live' || !sourceEnabled || !LIVE_HEALTH_URL) {
      setLiveProviderHealth(EMPTY_LIVE_PROVIDER_HEALTH)
      return
    }

    let cancelled = false
    const loadHealth = async () => {
      try {
        const response = await fetch(LIVE_HEALTH_URL, { cache: 'no-store' })
        if (!response.ok) return
        const parsed = parseLiveProviderHealth(await response.json())
        if (!cancelled && parsed) setLiveProviderHealth(parsed)
      } catch {
        if (!cancelled) setLiveProviderHealth((current) => ({ ...current, status: 'unavailable' }))
      }
    }

    void loadHealth()
    const timer = window.setInterval(() => { void loadHealth() }, 5_000)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [sourceEnabled, sourceMode])

  useEffect(() => {
    setStormCells([])
    if (!sourceEnabled || !floridaBoundary) {
      setSourceStatus('offline')
      return
    }

    let cancelled = false
    let source: LightningSource | null = null
    let unsubscribeCells: (() => void) | null = null
    let unsubscribeDiagnostics: (() => void) | null = null

    const createSource = async (): Promise<LightningSource> => {
      if (sourceMode === 'recorded') {
        const { RecordedLightningSource } = await import('./sources/RecordedLightningSource')
        return new RecordedLightningSource({
          url: RECORDED_SOURCE_URL,
          loop: true,
          playbackSpeed: recordedPlaybackSpeed,
        })
      }

      if (sourceMode === 'live') {
        const { WebSocketLightningSource } = await import('./sources/WebSocketLightningSource')
        return new WebSocketLightningSource(LIVE_SOURCE_URL)
      }

      const { SimulatedLightningSource } = await import('./simulation/SimulatedLightningSource')
      return new SimulatedLightningSource(floridaBoundary, simulationPreset)
    }

    void createSource().then((createdSource) => {
      if (cancelled) {
        createdSource.disconnect()
        return
      }

      source = createdSource
      if (supportsStormCells(source)) unsubscribeCells = source.subscribeCells(setStormCells)
      if (supportsDiagnostics(source)) {
        unsubscribeDiagnostics = source.subscribeDiagnostics(setSourceDiagnostics)
      }
      source.connect(receiveStrike, setSourceStatus)
    }).catch((error: unknown) => {
      console.warn('Unable to start lightning source.', error)
      setSourceStatus('offline')
    })

    return () => {
      cancelled = true
      unsubscribeCells?.()
      unsubscribeDiagnostics?.()
      source?.disconnect()
      setStormCells([])
    }
  }, [
    floridaBoundary,
    receiveStrike,
    recordedPlaybackSpeed,
    simulationPreset,
    sourceEnabled,
    sourceMode,
  ])

  const clearEvents = useCallback(() => {
    clearHistory()
    setStrikeCount(0)
    recentEventTimes.current = []
    setEventsPerMinute(0)
    setLatestFlashTimestamp(null)
    setLatestReceiveTimestamp(null)
    setSourceDiagnostics(EMPTY_SOURCE_DIAGNOSTICS)
  }, [clearHistory])

  const changeSourceMode = useCallback((nextSource: LightningSourceId) => {
    if (nextSource === sourceMode) return
    clearEvents()
    setStormCells([])
    setSourceStatus('offline')
    setLiveProviderHealth(EMPTY_LIVE_PROVIDER_HEALTH)
    setSourceMode(nextSource)
  }, [clearEvents, sourceMode])

  const scrubReplay = useCallback((time: number) => {
    scrubTo(time)
    if (archiveEnabled) void ensureArchiveWindow(clockOriginMs + time)
  }, [archiveEnabled, clockOriginMs, ensureArchiveWindow, scrubTo])

  return (
    <main className="app-shell">
      <WeatherScene
        boundary={floridaBoundary}
        counties={countyBoundaries}
        countyActivity={countyActivity}
        countySelection={countySelection}
        events={displayEvents}
        stormCells={observedCloudCells}
        cloudField={
          sourceMode === 'live' && (replayMode === 'live' || replayMode === 'catching-up')
            ? liveCloudField
            : null
        }
        sceneTime={sceneTime}
        cloudsEnabled={cloudsEnabled}
        resetViewRequest={resetViewRequest}
        onStrike={createManualStrike}
      />
      {sourceMode === 'live' && sourceEnabled ? (
        <StormRegionRanking clusters={liveStormClusters} />
      ) : (
        <CountyRanking
          entries={countyRanking}
          windowMinutes={countyWindow}
          metric={countyMetric}
          onWindowChange={setCountyWindow}
          onMetricChange={setCountyMetric}
          onSelectCounty={(countyId) => setCountySelection({ countyId, selectedAt: performance.now() })}
        />
      )}
      <ReplayTimeline
        mode={replayMode}
        time={timelineTime}
        minimum={timelineMinimum}
        maximum={timelineMaximum}
        epochTime={timelineEpochTime}
        speed={playbackSpeed}
        archiveLoading={archiveLoading}
        onScrub={scrubReplay}
        onTogglePlayback={togglePlayback}
        onReturnToLive={returnToLive}
        onSpeedChange={setPlaybackSpeed}
      />
      <Hud
        strikeCount={strikeCount}
        sourceMode={sourceMode}
        sourceEnabled={sourceEnabled}
        sourceStatus={sourceStatus}
        cloudsEnabled={cloudsEnabled}
        simulationPreset={simulationPreset}
        recordedPlaybackSpeed={recordedPlaybackSpeed}
        eventsPerMinute={eventsPerMinute}
        latestFlashTimestamp={latestFlashTimestamp}
        liveProviderHealth={liveProviderHealth}
        currentTime={currentTime}
        onSourceModeChange={changeSourceMode}
        onToggleSource={() => setSourceEnabled((current) => !current)}
        onToggleClouds={() => setCloudsEnabled((current) => !current)}
        onPresetChange={setSimulationPreset}
        onRecordedPlaybackSpeedChange={setRecordedPlaybackSpeed}
        onClearEvents={clearEvents}
        onResetView={() => setResetViewRequest((current) => current + 1)}
      />
      {import.meta.env.DEV && sourceMode === 'live' && (
        <LiveDiagnostics
          visible={diagnosticsVisible}
          eventsPerMinute={eventsPerMinute}
          latestEventTimestamp={latestFlashTimestamp}
          latestReceiveTimestamp={latestReceiveTimestamp}
          connectionStatus={sourceStatus}
          diagnostics={sourceDiagnostics}
          onToggle={() => setDiagnosticsVisible((current) => !current)}
        />
      )}
    </main>
  )
}

export default App
