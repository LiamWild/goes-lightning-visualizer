import type {
  CountyFeature,
  CountyFeatureCollection,
  GeoLinearRing,
  GeoPolygon,
  GeoPosition,
} from '../types/geo'
import type { LightningEvent } from '../types/lightning'

export const COUNTY_WINDOWS = [5, 15, 60] as const

export type CountyWindow = (typeof COUNTY_WINDOWS)[number]
export type CountyMetric = 'total' | 'density'

export interface CountyTotals {
  5: number
  15: number
  60: number
}

export interface CountyActivity {
  countyId: string
  name: string
  areaSquareMiles: number
  totals: CountyTotals
}

export interface CountyRankingEntry extends CountyActivity {
  total: number
  strikesPerSquareMile: number
}

interface CountyBounds {
  minLongitude: number
  minLatitude: number
  maxLongitude: number
  maxLatitude: number
}

interface IndexedCounty {
  countyId: string
  name: string
  areaSquareMiles: number
  polygons: GeoPolygon[]
  bounds: CountyBounds
}

export interface CountyIndex {
  counties: IndexedCounty[]
}

const SQUARE_METERS_PER_SQUARE_MILE = 2_589_988.110336
const FIVE_MINUTES_MS = 5 * 60_000
const FIFTEEN_MINUTES_MS = 15 * 60_000
const SIXTY_MINUTES_MS = 60 * 60_000

function geometryPolygons(feature: CountyFeature): GeoPolygon[] {
  return feature.geometry.type === 'Polygon'
    ? [feature.geometry.coordinates]
    : feature.geometry.coordinates
}

function calculateBounds(polygons: GeoPolygon[]): CountyBounds {
  const bounds: CountyBounds = {
    minLongitude: Number.POSITIVE_INFINITY,
    minLatitude: Number.POSITIVE_INFINITY,
    maxLongitude: Number.NEGATIVE_INFINITY,
    maxLatitude: Number.NEGATIVE_INFINITY,
  }

  polygons.forEach((polygon) => {
    polygon.forEach((ring) => {
      ring.forEach(([longitude, latitude]) => {
        bounds.minLongitude = Math.min(bounds.minLongitude, longitude)
        bounds.minLatitude = Math.min(bounds.minLatitude, latitude)
        bounds.maxLongitude = Math.max(bounds.maxLongitude, longitude)
        bounds.maxLatitude = Math.max(bounds.maxLatitude, latitude)
      })
    })
  })

  return bounds
}

function isPointInBounds([longitude, latitude]: GeoPosition, bounds: CountyBounds) {
  return longitude >= bounds.minLongitude
    && longitude <= bounds.maxLongitude
    && latitude >= bounds.minLatitude
    && latitude <= bounds.maxLatitude
}

function isPointInRing([longitude, latitude]: GeoPosition, ring: GeoLinearRing) {
  let inside = false

  for (let current = 0, previous = ring.length - 1; current < ring.length; previous = current, current += 1) {
    const [currentLongitude, currentLatitude] = ring[current]
    const [previousLongitude, previousLatitude] = ring[previous]
    const crossesLatitude = currentLatitude > latitude !== previousLatitude > latitude

    if (!crossesLatitude) continue

    const edgeLongitude = ((previousLongitude - currentLongitude) * (latitude - currentLatitude))
      / (previousLatitude - currentLatitude)
      + currentLongitude

    if (longitude < edgeLongitude) inside = !inside
  }

  return inside
}

function isPointInPolygon(point: GeoPosition, [outer, ...holes]: GeoPolygon) {
  return isPointInRing(point, outer) && !holes.some((hole) => isPointInRing(point, hole))
}

function distanceToBounds([longitude, latitude]: GeoPosition, bounds: CountyBounds) {
  const longitudeDistance = Math.max(
    bounds.minLongitude - longitude,
    0,
    longitude - bounds.maxLongitude,
  )
  const latitudeDistance = Math.max(
    bounds.minLatitude - latitude,
    0,
    latitude - bounds.maxLatitude,
  )

  return Math.hypot(longitudeDistance, latitudeDistance)
}

function locateCounty(
  event: LightningEvent,
  index: CountyIndex,
  allowSimulatedFallback: boolean,
) {
  const point: GeoPosition = [event.longitude, event.latitude]
  const exactCounty = index.counties.find((county) => (
    isPointInBounds(point, county.bounds)
      && county.polygons.some((polygon) => isPointInPolygon(point, polygon))
  ))

  if (exactCounty) return exactCounty.countyId

  // Simulation points can land in a coastal precision gap after projection. Development
  // mode assigns those events to the nearest county so test rankings remain useful.
  if (!allowSimulatedFallback || !event.stormCellId) return null

  return index.counties.reduce<IndexedCounty | null>((nearest, county) => {
    if (!nearest) return county
    return distanceToBounds(point, county.bounds) < distanceToBounds(point, nearest.bounds)
      ? county
      : nearest
  }, null)?.countyId ?? null
}

export function buildCountyIndex(collection: CountyFeatureCollection): CountyIndex {
  return {
    counties: collection.features.map((feature) => {
      const polygons = geometryPolygons(feature)

      return {
        countyId: feature.properties.GEOID,
        name: feature.properties.BASENAME,
        areaSquareMiles: Number(feature.properties.AREALAND) / SQUARE_METERS_PER_SQUARE_MILE,
        polygons,
        bounds: calculateBounds(polygons),
      }
    }),
  }
}

export function aggregateCountyActivity(
  events: LightningEvent[],
  sampleTime: number,
  index: CountyIndex,
  assignmentCache: Map<string, string | null>,
  allowSimulatedFallback = false,
): CountyActivity[] {
  const totalsByCounty = new Map<string, CountyTotals>()

  index.counties.forEach((county) => {
    totalsByCounty.set(county.countyId, { 5: 0, 15: 0, 60: 0 })
  })

  events.forEach((event) => {
    const age = sampleTime - event.createdAt
    if (age < 0 || age > SIXTY_MINUTES_MS) return

    let countyId = assignmentCache.get(event.id)
    if (countyId === undefined) {
      countyId = locateCounty(event, index, allowSimulatedFallback)
      assignmentCache.set(event.id, countyId)
    }

    if (!countyId) return
    const totals = totalsByCounty.get(countyId)
    if (!totals) return

    totals[60] += 1
    if (age <= FIFTEEN_MINUTES_MS) totals[15] += 1
    if (age <= FIVE_MINUTES_MS) totals[5] += 1
  })

  return index.counties.map((county) => ({
    countyId: county.countyId,
    name: county.name,
    areaSquareMiles: county.areaSquareMiles,
    totals: totalsByCounty.get(county.countyId) ?? { 5: 0, 15: 0, 60: 0 },
  }))
}

export function rankCountyActivity(
  activity: CountyActivity[],
  windowMinutes: CountyWindow,
  metric: CountyMetric,
  limit = 3,
): CountyRankingEntry[] {
  return activity
    .map((county) => {
      const total = county.totals[windowMinutes]
      return {
        ...county,
        total,
        strikesPerSquareMile: total / Math.max(county.areaSquareMiles, 0.01),
      }
    })
    .filter((county) => county.total > 0)
    .sort((left, right) => {
      const leftScore = metric === 'total' ? left.total : left.strikesPerSquareMile
      const rightScore = metric === 'total' ? right.total : right.strikesPerSquareMile
      return rightScore - leftScore || right.total - left.total || left.name.localeCompare(right.name)
    })
    .slice(0, limit)
}
