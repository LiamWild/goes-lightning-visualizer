import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { rankCountyActivity, type CountyMetric, type CountyWindow } from './counties/countyAggregation'
import { useCountyActivity } from './counties/useCountyActivity'
import { CountyRanking } from './components/CountyRanking'
import type { CountySelection } from './components/CountyLayer'
import { Hud } from './components/Hud'
import { RegionNavigation } from './components/RegionNavigation'
import { ReplayTimeline } from './components/ReplayTimeline'
import { StormRegionRanking } from './components/StormRegionRanking'
import { WeatherScene } from './components/WeatherScene'
import { VISUAL_CONFIG } from './config/visualConfig'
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
  CHECKING_LIVE_HEALTH,
  deriveHttpBaseUrl,
  describeLiveFeed,
  parseLiveProviderHealth,
  type LiveHealthCheck,
} from './live/liveProviderHealth'
import { useReplayController } from './replay/useReplayController'
import {
  supportsDiagnostics,
  supportsStormCells,
  type ConnectionStatus,
  type LightningSource,
  type SourceDiagnostics,
} from './sources/types'
import type {
  LightningEvent,
  LightningSourceId,
  StormCellVisualState,
} from './types/lightning'
import './App.css'

const EVENT_RATE_WINDOW_MS = 60_000
const RECORDED_SOURCE_URL = '/data/recorded-lightning.sample.json'
const LIVE_SOURCE_URL = (import.meta.env.VITE_LIGHTNING_WS_URL ?? '').trim()
const LIVE_API_BASE_URL = (
  import.meta.env.VITE_LIGHTNING_API_URL?.trim()
  || deriveHttpBaseUrl(LIVE_SOURCE_URL)
).replace(/\/$/, '')
const LIVE_HEALTH_URL = import.meta.env.VITE_LIGHTNING_HEALTH_URL?.trim()
  || (LIVE_API_BASE_URL ? `${LIVE_API_BASE_URL}/health` : '')
const HAS_CONFIGURED_LIVE_SOURCE = LIVE_SOURCE_URL.length > 0
const EMPTY_SOURCE_DIAGNOSTICS: SourceDiagnostics = { received: 0, duplicates: 0, malformed: 0 }
const EMPTY_ARCHIVED_EVENTS: LightningEvent[] = []

function App() {
  const [sourceMode, setSourceMode] = useState<LightningSourceId>('live')
  const activeSource = useRef<LightningSourceId>('live')
  const [sourceStatus, setSourceStatus] = useState<ConnectionStatus>(
    HAS_CONFIGURED_LIVE_SOURCE ? 'connecting' : 'offline',
  )
  const [liveStartedAt, setLiveStartedAt] = useState(() => Date.now())
  const [liveConnectedAt, setLiveConnectedAt] = useState<number | null>(null)
  const [stormCells, setStormCells] = useState<StormCellVisualState[]>([])
  const [eventsPerMinute, setEventsPerMinute] = useState(0)
  const [latestFlashTimestamp, setLatestFlashTimestamp] = useState<string | null>(null)
  const [latestReceiveTimestamp, setLatestReceiveTimestamp] = useState<number | null>(null)
  const [liveHealth, setLiveHealth] = useState<LiveHealthCheck>(CHECKING_LIVE_HEALTH)
  const [sourceDiagnostics, setSourceDiagnostics] = useState<SourceDiagnostics>(
    EMPTY_SOURCE_DIAGNOSTICS,
  )
  const [resetViewRequest, setResetViewRequest] = useState(0)
  const [hoveredState, setHoveredState] = useState<NationalStateSelection | null>(null)
  const [countyWindow, setCountyWindow] = useState<CountyWindow>(5)
  const [countyMetric, setCountyMetric] = useState<CountyMetric>('total')
  const [countySelection, setCountySelection] = useState<CountySelection | null>(null)
  const recentEventTimes = useRef<number[]>([])
  const clockOriginMs = useRef(Date.now() - performance.now()).current
  const geographicView = useGeographicView()
  const countyBoundaries = geographicView.selectedState?.counties ?? null
  const simulationBoundary = useMemo(() => {
    if (sourceMode !== 'simulated' || !geographicView.nationalStates) return null
    const feature = findStateFeature(geographicView.nationalStates, 'FL')
    return feature ? stateFeatureCollection(feature) : null
  }, [geographicView.nationalStates, sourceMode])
  const archiveEnabled = sourceMode === 'live' && LIVE_API_BASE_URL.length > 0
  const liveStormClusters = useLiveStormClusters(archiveEnabled, LIVE_API_BASE_URL)
  const sourceStormCells = sourceMode === 'live' ? liveStormClusters : stormCells
  const {
    range: archiveRange,
    events: archiveEvents,
    loading: archiveLoading,
    windowUnavailable: archiveUnavailable,
    ensureWindow: ensureArchiveWindow,
  } = useLiveArchive(archiveEnabled, LIVE_API_BASE_URL, clockOriginMs)
  const archivedEvents = archiveEnabled ? archiveEvents : EMPTY_ARCHIVED_EVENTS
  const archiveOldestEpoch = archiveEnabled && archiveRange.oldest
    ? Date.parse(archiveRange.oldest)
    : null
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
  const showingLiveActivity = archiveEnabled && replayMode === 'live'
  const nationalStateActivity = useStateActivitySummary(showingLiveActivity, LIVE_API_BASE_URL)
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
    const observedCloudCells = displayCells.length > 0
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
  ])

  useEffect(() => {
    if (!archiveEnabled || archiveUnavailable) return
    void ensureArchiveWindow(timelineEpochTime)
  }, [archiveEnabled, archiveUnavailable, ensureArchiveWindow, timelineEpochTime])

  const receiveStrike = useCallback((event: LightningEvent) => {
    const now = performance.now()
    recentEventTimes.current = [
      ...recentEventTimes.current.filter((time) => time > now - EVENT_RATE_WINDOW_MS),
      now,
    ]
    setEventsPerMinute(recentEventTimes.current.length)
    recordEvent(event)
    if (event.source === 'live') {
      setLatestFlashTimestamp(event.timestamp)
      setLatestReceiveTimestamp(Date.now())
    }
  }, [recordEvent])

  useEffect(() => {
    const cleanupTimer = window.setInterval(() => {
      const now = performance.now()
      const rateCutoff = now - EVENT_RATE_WINDOW_MS

      recentEventTimes.current = recentEventTimes.current.filter((time) => time > rateCutoff)
      setEventsPerMinute(recentEventTimes.current.length)
    }, 500)

    return () => window.clearInterval(cleanupTimer)
  }, [])

  const liveSocketOpen = sourceMode === 'live' && sourceStatus === 'connected'
  useEffect(() => {
    if (sourceMode !== 'live' || !HAS_CONFIGURED_LIVE_SOURCE || !LIVE_HEALTH_URL) return

    const controller = new AbortController()
    let timer: number | undefined
    const loadHealth = async () => {
      try {
        const response = await fetch(LIVE_HEALTH_URL, {
          cache: 'no-store',
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(liveSocketOpen ? 10_000 : 65_000)]),
        })
        const provider = response.ok ? parseLiveProviderHealth(await response.json()) : null
        if (!controller.signal.aborted) {
          setLiveHealth(provider ? { kind: 'verified', checkedAt: Date.now(), provider } : { kind: 'unverified' })
        }
      } catch {
        // A cold-start page, time-out, or blocked HTTP response cannot diagnose NOAA or the socket.
        if (!controller.signal.aborted) setLiveHealth({ kind: 'unverified' })
      } finally {
        if (!controller.signal.aborted) timer = window.setTimeout(() => { void loadHealth() }, 5_000)
      }
    }

    void loadHealth()
    return () => {
      controller.abort()
      window.clearInterval(timer)
    }
  }, [sourceMode, liveSocketOpen])

  useEffect(() => {
    if ((sourceMode === 'live' && !HAS_CONFIGURED_LIVE_SOURCE)
      || (sourceMode === 'simulated' && !simulationBoundary)) return

    let cancelled = false
    let source: LightningSource | null = null
    let unsubscribeCells: (() => void) | null = null
    let unsubscribeDiagnostics: (() => void) | null = null
    const isCurrent = () => !cancelled && activeSource.current === sourceMode

    const createSource = async (): Promise<LightningSource> => {
      if (sourceMode === 'recorded') {
        const { RecordedLightningSource } = await import('./sources/RecordedLightningSource')
        return new RecordedLightningSource({
          url: RECORDED_SOURCE_URL,
          loop: true,
        })
      }

      if (sourceMode === 'live') {
        const { WebSocketLightningSource } = await import('./sources/WebSocketLightningSource')
        return new WebSocketLightningSource(LIVE_SOURCE_URL)
      }

      const { SimulatedLightningSource } = await import('./simulation/SimulatedLightningSource')
      if (!simulationBoundary) throw new Error('Florida simulation boundary is unavailable')
      return new SimulatedLightningSource(simulationBoundary, DEFAULT_SIMULATION_PRESET)
    }

    void createSource().then((createdSource) => {
      if (!isCurrent()) {
        createdSource.disconnect()
        return
      }

      source = createdSource
      if (supportsStormCells(source)) {
        unsubscribeCells = source.subscribeCells((cells) => {
          if (isCurrent()) setStormCells(cells)
        })
      }
      if (supportsDiagnostics(source)) {
        unsubscribeDiagnostics = source.subscribeDiagnostics((diagnostics) => {
          if (isCurrent()) setSourceDiagnostics(diagnostics)
        })
      }
      source.connect(
        (event) => {
          if (isCurrent() && event.source === sourceMode) receiveStrike(event)
        },
        (status) => {
          if (!isCurrent()) return
          if (sourceMode === 'live' && status === 'connected') {
            setLiveConnectedAt(Date.now())
            setLiveHealth(CHECKING_LIVE_HEALTH)
            setLatestFlashTimestamp(null)
            setLatestReceiveTimestamp(null)
            recentEventTimes.current = []
            setEventsPerMinute(0)
          }
          setSourceStatus(status)
        },
      )
    }).catch((error: unknown) => {
      if (!isCurrent()) return
      console.warn('Unable to start lightning source.', error)
      setSourceStatus('offline')
    })

    return () => {
      cancelled = true
      unsubscribeCells?.()
      unsubscribeDiagnostics?.()
      source?.disconnect()
    }
  }, [
    simulationBoundary,
    receiveStrike,
    sourceMode,
  ])

  const changeSourceMode = useCallback((nextSource: LightningSourceId) => {
    if (nextSource === activeSource.current) return
    activeSource.current = nextSource
    clearHistory()
    recentEventTimes.current = []
    setEventsPerMinute(0)
    setLatestFlashTimestamp(null)
    setLatestReceiveTimestamp(null)
    setSourceDiagnostics(EMPTY_SOURCE_DIAGNOSTICS)
    setStormCells([])
    setSourceStatus(nextSource === 'live' && !HAS_CONFIGURED_LIVE_SOURCE ? 'offline' : 'connecting')
    setLiveConnectedAt(null)
    setLiveStartedAt(Date.now())
    setLiveHealth(CHECKING_LIVE_HEALTH)
    setSourceMode(nextSource)
  }, [clearHistory])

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
  const canReplay = timelineMaximum - timelineMinimum >= 100
  const displayStatus = sourceMode === 'simulated' && geographicView.error && !simulationBoundary
    ? 'offline'
    : sourceStatus
  const liveFeedStatus = describeLiveFeed({
    configured: HAS_CONFIGURED_LIVE_SOURCE,
    connection: sourceStatus,
    connectedAt: liveConnectedAt,
    startedAt: liveStartedAt,
    health: liveHealth,
    latestFlashTimestamp,
    latestReceiveTimestamp,
    now: clockOriginMs + timelineMaximum,
  })

  return (
    <main className="app-shell">
      <WeatherScene
        nationalStates={geographicView.nationalStates}
        nationalElevationGrid={geographicView.nationalElevationGrid}
        nationalEvents={countyEvents}
        nationalStateActivity={showingLiveActivity ? nationalStateActivity : undefined}
        selectedState={geographicView.selectedState}
        stateEvents={stateEvents}
        stateCloudEvents={stateCloudEvents}
        countyActivity={countyActivity}
        countySelection={countySelection}
        stormCells={stateStormCells}
        sceneTime={sceneTime}
        sampleEpochTime={timelineEpochTime}
        sourceMode={sourceMode}
        resetViewRequest={resetViewRequest}
        onStateHover={setHoveredState}
        onStateSelect={selectState}
      />
      <div className="map-chrome">
        <Hud
          sourceMode={sourceMode}
          sourceStatus={displayStatus}
          replayMode={replayMode}
          archiveLoading={archiveEnabled && archiveLoading}
          archiveUnavailable={archiveEnabled && archiveUnavailable}
          replayHasEvents={countyEvents.length > 0}
          eventsPerMinute={eventsPerMinute}
          latestFlashTimestamp={latestFlashTimestamp}
          latestReceiveTimestamp={latestReceiveTimestamp}
          liveFeedStatus={liveFeedStatus}
          providerLatency={liveHealth.kind === 'verified' ? liveHealth.provider.estimatedLatencySeconds : null}
          diagnostics={sourceDiagnostics}
          onSourceModeChange={changeSourceMode}
        />
        <div className="map-tools">
          <RegionNavigation
            regionName={regionName}
            isNational={!geographicView.selectedStateId}
            onReturnToNational={returnToNational}
            onResetView={() => setResetViewRequest((current) => current + 1)}
          />
          {geographicView.error && <p role="status" className="map-error">{geographicView.error}</p>}
          {isFloridaDetail && (
            <details className="regional-activity">
              <summary>Florida activity</summary>
              {sourceMode === 'live' && replayMode === 'live' ? (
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
              )}
            </details>
          )}
        </div>
      </div>
      <footer className="map-footer">
        <ReplayTimeline
          mode={replayMode}
          time={timelineTime}
          minimum={timelineMinimum}
          maximum={timelineMaximum}
          epochTime={timelineEpochTime}
          speed={playbackSpeed}
          available={canReplay}
          isNoaa={sourceMode === 'live'}
          onScrub={scrubReplay}
          onTogglePlayback={togglePlayback}
          onReturnToLive={returnToLive}
          onSpeedChange={setPlaybackSpeed}
        />
        <div className="map-attribution">
          {sourceMode === 'live' && (
            <a href="https://www.goes-r.gov/spacesegment/glm.html" target="_blank" rel="noopener noreferrer">
              Lightning · NOAA GOES GLM
            </a>
          )}
          <a
            href="https://oceanwatch.pifsc.noaa.gov/erddap/griddap/ETOPO_2022_v1_60s.html"
            target="_blank"
            rel="noopener noreferrer"
          >
            Terrain · NOAA NCEI ETOPO 2022
          </a>
        </div>
      </footer>
    </main>
  )
}

export default App
