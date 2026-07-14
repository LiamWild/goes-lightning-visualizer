import { useMemo, useState } from 'react'
import { VISUAL_CONFIG } from '../../config/visualConfig'
import {
  defaultStateId,
  defaultStateName,
  isContiguousState,
} from '../../geography/nationalGeometry'
import {
  createContiguousUSProjection,
  proceduralContiguousUSElevation,
} from '../../geography/nationalProjection'
import {
  aggregateNationalStateActivity,
  createNationalStateLocator,
  deriveNationalWeatherLayers,
} from '../../geography/stateAggregation'
import {
  DEFAULT_NATIONAL_OVERVIEW_CONFIG,
  type GeographicProjection,
  type NationalOverviewRenderConfig,
  type NationalStateActivity,
  type NationalStateFeatureCollection,
  type NationalStateSelection,
  type StateFeatureAccessor,
  type TerrainElevationSampler,
} from '../../geography/nationalTypes'
import type { LightningEvent } from '../../types/lightning'
import { GeographicStateSurface } from './GeographicStateSurface'
import { NationalCloudLayer, NationalFlashLayer } from './NationalWeatherLayers'

export interface NationalOverviewProps {
  states: NationalStateFeatureCollection
  events: LightningEvent[]
  stateActivity?: ReadonlyMap<string, NationalStateActivity>
  projection?: GeographicProjection
  elevationSampler?: TerrainElevationSampler
  sampleTimeMs?: number
  config?: Partial<NationalOverviewRenderConfig>
  selectedStateId?: string | null
  getStateId?: StateFeatureAccessor
  getStateName?: StateFeatureAccessor
  onStateHover?: (selection: NationalStateSelection | null) => void
  onStateSelect?: (selection: NationalStateSelection) => void
}

function emptyActivity(stateId: string, stateName: string): NationalStateActivity {
  return {
    stateId,
    stateName,
    flashes5m: 0,
    flashes15m: 0,
    flashes60m: 0,
    latestFlashTimestamp: null,
  }
}

function activityCountForWindow(
  activity: NationalStateActivity,
  windowMinutes: NationalOverviewRenderConfig['activityWindowMinutes'],
) {
  if (windowMinutes === 5) return activity.flashes5m
  if (windowMinutes === 60) return activity.flashes60m
  return activity.flashes15m
}

export function NationalOverview({
  states,
  events,
  stateActivity,
  projection: projectionOverride,
  elevationSampler = proceduralContiguousUSElevation,
  sampleTimeMs,
  config: configOverride,
  selectedStateId = null,
  getStateId = defaultStateId,
  getStateName = defaultStateName,
  onStateHover,
  onStateSelect,
}: NationalOverviewProps) {
  const [hoveredStateId, setHoveredStateId] = useState<string | null>(null)
  const projection = useMemo(
    () => projectionOverride ?? createContiguousUSProjection(),
    [projectionOverride],
  )
  const config = useMemo<NationalOverviewRenderConfig>(() => ({
    ...DEFAULT_NATIONAL_OVERVIEW_CONFIG,
    ...configOverride,
  }), [configOverride])
  const sampleTime = sampleTimeMs ?? Date.now()
  const contiguousStates = useMemo(
    () => states.features.filter(isContiguousState),
    [states.features],
  )
  const locator = useMemo(
    () => createNationalStateLocator(contiguousStates, getStateId, getStateName),
    [contiguousStates, getStateId, getStateName],
  )
  const resolvedActivity = useMemo(
    () => stateActivity ?? aggregateNationalStateActivity(locator, events, sampleTime),
    [events, locator, sampleTime, stateActivity],
  )
  const maximumActivity = useMemo(() => Math.max(
    1,
    ...[...resolvedActivity.values()].map((activity) => (
      activityCountForWindow(activity, config.activityWindowMinutes)
    )),
  ), [config.activityWindowMinutes, resolvedActivity])
  const weatherLayers = useMemo(() => deriveNationalWeatherLayers(
    locator,
    events,
    sampleTime,
    config.maximumVisibleFlashes,
    config.maximumCloudCells,
  ), [config.maximumCloudCells, config.maximumVisibleFlashes, events, locator, sampleTime])

  const selectionFor = (feature: (typeof contiguousStates)[number]) => {
    const id = getStateId(feature)
    const name = getStateName(feature)
    return {
      id,
      name,
      feature,
      activity: resolvedActivity.get(id) ?? emptyActivity(id, name),
    }
  }

  return (
    <group name="national-overview">
      {contiguousStates.map((feature) => {
        const selection = selectionFor(feature)
        const count = activityCountForWindow(selection.activity, config.activityWindowMinutes)
        const relativeActivity = Math.log1p(count) / Math.log1p(maximumActivity)
        const absoluteScale = config.activityWindowMinutes === 5
          ? 24
          : config.activityWindowMinutes === 15 ? 72 : 240
        const absoluteActivity = 1 - Math.exp(-count / absoluteScale)
        const activityStrength = count === 0
          ? 0
          : relativeActivity * (0.18 + absoluteActivity * 0.82)
        return (
          <GeographicStateSurface
            key={selection.id}
            feature={feature}
            projection={projection}
            elevationSampler={elevationSampler}
            config={config}
            activityStrength={activityStrength}
            hovered={hoveredStateId === selection.id}
            selected={selectedStateId === selection.id}
            onHoverChange={(hovered) => {
              setHoveredStateId(hovered ? selection.id : null)
              onStateHover?.(hovered ? selection : null)
            }}
            onSelect={() => onStateSelect?.(selection)}
          />
        )
      })}

      {config.cloudsEnabled && (
        <NationalCloudLayer
          cells={weatherLayers.cloudCells}
          projection={projection}
          elevationSampler={elevationSampler}
          terrainVerticalScale={config.terrainVerticalScale}
        />
      )}
      <NationalFlashLayer
        events={weatherLayers.newestEvents}
        projection={projection}
        elevationSampler={elevationSampler}
        terrainVerticalScale={config.terrainVerticalScale}
        sampleTimeMs={sampleTime}
      />

      <ambientLight color={VISUAL_CONFIG.colors.ambientLight} intensity={0.04} />
    </group>
  )
}
