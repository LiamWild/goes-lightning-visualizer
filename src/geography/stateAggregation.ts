import type { LightningEvent } from '../types/lightning'
import {
  defaultStateId,
  defaultStateName,
  featureBounds,
  pointInState,
} from './nationalGeometry'
import type {
  NationalCloudCell,
  NationalStateActivity,
  NationalStateFeature,
  StateFeatureAccessor,
} from './nationalTypes'

interface StateIndexEntry {
  feature: NationalStateFeature
  id: string
  name: string
  bounds: ReturnType<typeof featureBounds>
}

export interface NationalStateLocator {
  entries: StateIndexEntry[]
  locate(longitude: number, latitude: number): StateIndexEntry | null
}

export function createNationalStateLocator(
  states: NationalStateFeature[],
  getStateId: StateFeatureAccessor = defaultStateId,
  getStateName: StateFeatureAccessor = defaultStateName,
): NationalStateLocator {
  const entries = states.map((feature) => ({
    feature,
    id: getStateId(feature),
    name: getStateName(feature),
    bounds: featureBounds(feature),
  }))
  const bucketSizeDegrees = 4
  const buckets = new Map<string, StateIndexEntry[]>()
  const bucketKey = (longitude: number, latitude: number) => (
    `${Math.floor(longitude / bucketSizeDegrees)}:${Math.floor(latitude / bucketSizeDegrees)}`
  )
  entries.forEach((entry) => {
    const minimumLongitudeBucket = Math.floor(entry.bounds.minLongitude / bucketSizeDegrees)
    const maximumLongitudeBucket = Math.floor(entry.bounds.maxLongitude / bucketSizeDegrees)
    const minimumLatitudeBucket = Math.floor(entry.bounds.minLatitude / bucketSizeDegrees)
    const maximumLatitudeBucket = Math.floor(entry.bounds.maxLatitude / bucketSizeDegrees)
    for (
      let longitudeBucket = minimumLongitudeBucket;
      longitudeBucket <= maximumLongitudeBucket;
      longitudeBucket += 1
    ) {
      for (
        let latitudeBucket = minimumLatitudeBucket;
        latitudeBucket <= maximumLatitudeBucket;
        latitudeBucket += 1
      ) {
        const key = `${longitudeBucket}:${latitudeBucket}`
        const bucket = buckets.get(key) ?? []
        bucket.push(entry)
        buckets.set(key, bucket)
      }
    }
  })

  return {
    entries,
    locate(longitude, latitude) {
      const candidates = buckets.get(bucketKey(longitude, latitude)) ?? []
      return candidates.find((entry) => (
        longitude >= entry.bounds.minLongitude
        && longitude <= entry.bounds.maxLongitude
        && latitude >= entry.bounds.minLatitude
        && latitude <= entry.bounds.maxLatitude
        && pointInState(longitude, latitude, entry.feature)
      )) ?? null
    },
  }
}

function eventTime(event: LightningEvent) {
  const parsed = Date.parse(event.timestamp)
  return Number.isFinite(parsed) ? parsed : Number.NEGATIVE_INFINITY
}

export function aggregateNationalStateActivity(
  locator: NationalStateLocator,
  events: LightningEvent[],
  sampleTimeMs: number,
) {
  const activity = new Map<string, NationalStateActivity>()
  locator.entries.forEach((entry) => {
    activity.set(entry.id, {
      stateId: entry.id,
      stateName: entry.name,
      flashes5m: 0,
      flashes15m: 0,
      flashes60m: 0,
      latestFlashTimestamp: null,
    })
  })

  events.forEach((event) => {
    const timestamp = eventTime(event)
    const ageMs = sampleTimeMs - timestamp
    if (ageMs < 0 || ageMs > 60 * 60_000) return
    const state = locator.locate(event.longitude, event.latitude)
    if (!state) return
    const stateActivity = activity.get(state.id)
    if (!stateActivity) return
    stateActivity.flashes60m += 1
    if (ageMs <= 15 * 60_000) stateActivity.flashes15m += 1
    if (ageMs <= 5 * 60_000) stateActivity.flashes5m += 1
    if (
      stateActivity.latestFlashTimestamp === null
      || timestamp > Date.parse(stateActivity.latestFlashTimestamp)
    ) {
      stateActivity.latestFlashTimestamp = event.timestamp
    }
  })

  return activity
}

export function newestNationalEvents(
  locator: NationalStateLocator,
  events: LightningEvent[],
  limit: number,
  sampleTimeMs: number,
) {
  return events
    .filter((event) => {
      const ageMs = sampleTimeMs - eventTime(event)
      return ageMs >= 0
        && ageMs <= 15 * 60_000
        && locator.locate(event.longitude, event.latitude) !== null
    })
    .sort((left, right) => eventTime(right) - eventTime(left))
    .slice(0, Math.max(0, limit))
}

export function deriveNationalCloudCells(
  locator: NationalStateLocator,
  events: LightningEvent[],
  sampleTimeMs: number,
  limit = 10,
) {
  const cells = new Map<string, Omit<NationalCloudCell, 'id' | 'intensity'>>()
  events.forEach((event) => {
    const ageMs = sampleTimeMs - eventTime(event)
    if (ageMs < 0 || ageMs > 15 * 60_000) return
    if (!locator.locate(event.longitude, event.latitude)) return
    const gridLongitude = Math.round(event.longitude / 3) * 3
    const gridLatitude = Math.round(event.latitude / 2.2) * 2.2
    const id = `${gridLongitude}:${gridLatitude}`
    const cell = cells.get(id) ?? {
      longitude: 0,
      latitude: 0,
      count: 0,
    }
    const recency = Math.exp(-ageMs / (8 * 60_000))
    cell.longitude += event.longitude * recency
    cell.latitude += event.latitude * recency
    cell.count += recency
    cells.set(id, cell)
  })

  return [...cells.entries()]
    .sort(([, left], [, right]) => right.count - left.count)
    .slice(0, Math.max(0, limit))
    .map(([id, cell]) => ({
      id,
      longitude: cell.longitude / Math.max(cell.count, 0.001),
      latitude: cell.latitude / Math.max(cell.count, 0.001),
      count: cell.count,
      intensity: 1 - Math.exp(-cell.count / 6),
    }))
}

export function deriveNationalWeatherLayers(
  locator: NationalStateLocator,
  events: LightningEvent[],
  sampleTimeMs: number,
  eventLimit: number,
  cloudLimit: number,
) {
  const newestCandidates: LightningEvent[] = []
  const cells = new Map<string, Omit<NationalCloudCell, 'id' | 'intensity'>>()

  events.forEach((event) => {
    const ageMs = sampleTimeMs - eventTime(event)
    if (ageMs < 0 || ageMs > 15 * 60_000) return
    if (!locator.locate(event.longitude, event.latitude)) return

    newestCandidates.push(event)
    const gridLongitude = Math.round(event.longitude / 3) * 3
    const gridLatitude = Math.round(event.latitude / 2.2) * 2.2
    const id = `${gridLongitude}:${gridLatitude}`
    const cell = cells.get(id) ?? { longitude: 0, latitude: 0, count: 0 }
    const recency = Math.exp(-ageMs / (8 * 60_000))
    cell.longitude += event.longitude * recency
    cell.latitude += event.latitude * recency
    cell.count += recency
    cells.set(id, cell)
  })

  return {
    newestEvents: newestCandidates
      .sort((left, right) => eventTime(right) - eventTime(left))
      .slice(0, Math.max(0, eventLimit)),
    cloudCells: [...cells.entries()]
      .sort(([, left], [, right]) => right.count - left.count)
      .slice(0, Math.max(0, cloudLimit))
      .map(([id, cell]) => ({
        id,
        longitude: cell.longitude / Math.max(cell.count, 0.001),
        latitude: cell.latitude / Math.max(cell.count, 0.001),
        count: cell.count,
        intensity: 1 - Math.exp(-cell.count / 6),
      })),
  }
}
