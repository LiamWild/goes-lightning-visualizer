import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { CloudFieldDebugMode } from './clouds/weatherIntensityField'
import { rankCountyActivity, type CountyMetric, type CountyWindow } from './counties/countyAggregation'
import { useCountyActivity } from './counties/useCountyActivity'
import { CountyRanking } from './components/CountyRanking'
import type { CountySelection } from './components/CountyLayer'
import { Hud } from './components/Hud'
import { LiveDiagnostics } from './components/LiveDiagnostics'
import { RegionNavigation } from './components/RegionNavigation'
import { ReplayTimeline } from './components/ReplayTimeline'
import { StormRegionRanking } from './components/StormRegionRanking'
import { WeatherScene } from './components/WeatherScene'
import { VISUAL_CONFIG, type CloudQuality } from './config/visualConfig'
import { DEFAULT_SIMULATION_PRESET } from './config/simulationConfig'
import { useLiveArchive } from './archive/useLiveArchive'
import { deriveLiveCloudCells } from './live/deriveLiveCloudCells'
import { useLiveStormClusters } from './live/useLiveStormClusters'
import { useGeographicView } from './geography/useGeographicView'
import { useStateActivitySummary } from './geography/useStateActivitySummary'
import {
  filterEventsForRegion,
  projectCellsForRegion,
  projectEventsForRegion,
} from './geography/viewData'
import {
  findStateFeature,
  stateFeatureCollection,
} from './geography/geographyConfig'
import type { NationalStateSelection } from './geography/nationalTypes'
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
import type {
  LightningEvent,
  LightningSourceId,
  Point3,
  StormCellVisualState,
} from './types/lightning'
import { scenePositionToGeographic } from './utils/geographyGeometry'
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
const HAS_CONFIGURED_LIVE_SOURCE = LIVE_SOURCE_URL.length > 0
const EMPTY_SOURCE_DIAGNOSTICS: SourceDiagnostics = { received: 0, duplicates: 0, malformed: 0 }

function App() {
  const [strikeCount, setStrikeCount] = useState(0)
  const [sourceMode, setSourceMode] = useState<LightningSourceId>(
    HAS_CONFIGURED_LIVE_SOURCE ? 'live' : 'simulated',
  )
  const [sourceEnabled, setSourceEnabled] = useState(HAS_CONFIGURED_LIVE_SOURCE)
  const [sourceStatus, setSourceStatus] = useState<ConnectionStatus>('offline')
  const [cloudsEnabled, setCloudsEnabled] = useState(true)
  const [cloudQuality, setCloudQuality] = useState<CloudQuality>('medium')
  const [cloudDebugMode, setCloudDebugMode] = useState<CloudFieldDebugMode>('off')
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
  const [hoveredState, setHoveredState] = useState<NationalStateSelection | null>(null)
  const [countyWindow, setCountyWindow] = useState<CountyWindow>(5)
  const [countyMetric, setCountyMetric] = useState<CountyMetric>('total')
  const [countySelection, setCountySelection] = useState<CountySelection | null>(null)
  const nextEventId = useRef(1)
  const recentEventTimes = useRef<number[]>([])
  const clockOriginMs = useRef(Date.now() - performance.now()).current
  const geographicView = useGeographicView()
  const countyBoundaries = geographicView.selectedState?.counties ?? null
  const simulationBoundary = useMemo(() => {
    if (!geographicView.nationalStates) return null
    const feature = findStateFeature(geographicView.nationalStates, 'FL')
    return feature ? stateFeatureCollection(feature) : null
  }, [geographicView.nationalStates])
  const archiveEnabled = sourceMode === 'live' && sourceEnabled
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
  const nationalStateActivity = useStateActivitySummary(
    archiveEnabled && (replayMode === 'live' || replayMode === 'catching-up'),
    LIVE_API_BASE_URL,
  )
  const stateCountyEvents = useMemo(() => {
    const selected = geographicView.selectedState
    if (!selected) return []
    return filterEventsForRegion(countyEvents, selected.boundary, selected.config)
  }, [countyEvents, geographicView.selectedState])
  const cloudHistoryEvents = useMemo(() => {
    const minimumTime = timelineTime - VISUAL_CONFIG.clouds.field.retentionMs
    const candidates = sourceMode === 'live'
      ? [...archivedEvents, ...countyEvents]
      : countyEvents
    const uniqueEvents = new Map<string, LightningEvent>()

    candidates.forEach((event) => {
      if (event.createdAt < minimumTime || event.createdAt > timelineTime) return
      uniqueEvents.set(event.id, event)
    })

    return [...uniqueEvents.values()].sort((left, right) => left.createdAt - right.createdAt)
  }, [archivedEvents, countyEvents, sourceMode, timelineTime])
  const regionalCloudEvents = useMemo(() => {
    const selected = geographicView.selectedState
    if (!selected) return []
    return filterEventsForRegion(cloudHistoryEvents, selected.boundary, selected.config)
  }, [cloudHistoryEvents, geographicView.selectedState])
  const countyActivity = useCountyActivity(countyBoundaries, stateCountyEvents, timelineTime)
  const countyRanking = useMemo(() => (
    rankCountyActivity(countyActivity, countyWindow, countyMetric)
  ), [countyActivity, countyMetric, countyWindow])
  const regionalDisplayEvents = useMemo(() => {
    const selected = geographicView.selectedState
    if (!selected) return []
    return filterEventsForRegion(displayEvents, selected.boundary, selected.config)
  }, [displayEvents, geographicView.selectedState])
  const stateEvents = useMemo(() => {
    const selected = geographicView.selectedState
    if (!selected) return []
    return projectEventsForRegion(
      regionalDisplayEvents,
      selected.config,
      selected.elevationGrid,
    )
  }, [geographicView.selectedState, regionalDisplayEvents])
  const stateCloudEvents = useMemo(() => {
    const selected = geographicView.selectedState
    if (!selected) return []
    return projectEventsForRegion(
      regionalCloudEvents,
      selected.config,
      selected.elevationGrid,
    )
  }, [geographicView.selectedState, regionalCloudEvents])
  const stateStormCells = useMemo(() => {
    const selected = geographicView.selectedState
    if (!selected) return []
    const observedCloudCells = sourceMode !== 'recorded' && displayCells.length > 0
      ? displayCells
      : deriveLiveCloudCells(regionalDisplayEvents, sceneTime ?? performance.now())
    return projectCellsForRegion(
      observedCloudCells,
      selected.boundary,
      selected.config,
      selected.elevationGrid,
    )
  }, [
    displayCells,
    geographicView.selectedState,
    regionalDisplayEvents,
    sceneTime,
    sourceMode,
  ])

  useEffect(() => {
    if (!archiveEnabled) return
    void ensureArchiveWindow(timelineEpochTime)
  }, [archiveEnabled, ensureArchiveWindow, replayMode, timelineEpochTime])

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
    const selected = geographicView.selectedState
    if (!selected) return
    const [longitude, latitude] = scenePositionToGeographic(
      position,
      selected.config.projection,
    )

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
  }, [geographicView.selectedState, receiveStrike])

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
    if (!sourceEnabled || (sourceMode === 'simulated' && !simulationBoundary)) {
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
      if (!simulationBoundary) throw new Error('Florida simulation boundary is unavailable')
      return new SimulatedLightningSource(simulationBoundary, simulationPreset)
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
    simulationBoundary,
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
  const selectState = useCallback((selection: NationalStateSelection) => {
    setHoveredState(null)
    setCountySelection(null)
    geographicView.selectState(selection.id)
  }, [geographicView])
  const returnToNational = useCallback(() => {
    setHoveredState(null)
    setCountySelection(null)
    geographicView.returnToNational()
  }, [geographicView])
  const isFloridaDetail = geographicView.selectedState?.config.id === 'FL'
  const regionName = geographicView.selectedStateName
    ?? hoveredState?.name
    ?? (geographicView.loading ? 'Loading United States' : 'United States')

  return (
    <main className="app-shell">
      <WeatherScene
        nationalStates={geographicView.nationalStates}
        nationalElevationGrid={geographicView.nationalElevationGrid}
        nationalEvents={countyEvents}
        nationalStateActivity={nationalStateActivity}
        selectedState={geographicView.selectedState}
        stateEvents={stateEvents}
        stateCloudEvents={stateCloudEvents}
        countyActivity={countyActivity}
        countySelection={countySelection}
        stormCells={stateStormCells}
        sceneTime={sceneTime}
        sampleEpochTime={timelineEpochTime}
        cloudsEnabled={cloudsEnabled}
        cloudQuality={cloudQuality}
        cloudDebugMode={cloudDebugMode}
        resetViewRequest={resetViewRequest}
        onStateHover={setHoveredState}
        onStateSelect={selectState}
        onStrike={createManualStrike}
      />
      <RegionNavigation
        regionName={regionName}
        isNational={!geographicView.selectedStateId}
        onReturnToNational={returnToNational}
      />
      {isFloridaDetail && (
        sourceMode === 'live' && sourceEnabled ? (
          <StormRegionRanking clusters={stateStormCells} />
        ) : (
          <CountyRanking
            entries={countyRanking}
            windowMinutes={countyWindow}
            metric={countyMetric}
            onWindowChange={setCountyWindow}
            onMetricChange={setCountyMetric}
            onSelectCounty={(countyId) => setCountySelection({ countyId, selectedAt: performance.now() })}
          />
        )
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
        cloudQuality={cloudQuality}
        cloudDebugMode={cloudDebugMode}
        simulationPreset={simulationPreset}
        recordedPlaybackSpeed={recordedPlaybackSpeed}
        eventsPerMinute={eventsPerMinute}
        latestFlashTimestamp={latestFlashTimestamp}
        liveProviderHealth={liveProviderHealth}
        currentTime={currentTime}
        onSourceModeChange={changeSourceMode}
        onToggleSource={() => setSourceEnabled((current) => !current)}
        onToggleClouds={() => setCloudsEnabled((current) => !current)}
        onCloudQualityChange={setCloudQuality}
        onCloudDebugModeChange={setCloudDebugMode}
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
      <a
        className="terrain-attribution"
        href="https://github.com/tilezen/joerd/blob/master/docs/attribution.md"
        target="_blank"
        rel="noopener noreferrer"
      >
        Terrain · Mapzen · USGS 3DEP, GMTED2010, SRTM · NOAA ETOPO1
      </a>
    </main>
  )
}

export default App
