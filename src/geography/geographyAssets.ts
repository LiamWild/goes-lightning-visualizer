import type {
  CountyFeatureCollection,
  GeoBoundaryFeatureCollection,
  StateFeatureCollection,
} from '../types/geo'
import type { ElevationGrid, GeographyConfig, StateId } from './types'
import {
  findStateFeature,
  getStateGeographyConfig,
  stateFeatureCollection,
  USA_GEOGRAPHY_CONFIG,
} from './geographyConfig'

type Fetcher = typeof fetch

let nationalBoundaryPromise: Promise<StateFeatureCollection> | null = null
const stateBoundaryPromises = new Map<StateId, Promise<GeoBoundaryFeatureCollection>>()
const terrainPromises = new Map<string, Promise<ElevationGrid>>()

async function fetchJson<T>(url: string, fetcher: Fetcher): Promise<T> {
  const response = await fetcher(url)
  if (!response.ok) throw new Error(`Geographic asset request failed (${response.status}): ${url}`)
  return response.json() as Promise<T>
}

export function loadNationalBoundary(fetcher: Fetcher = fetch) {
  if (!nationalBoundaryPromise) {
    nationalBoundaryPromise = fetchJson<StateFeatureCollection>(
      USA_GEOGRAPHY_CONFIG.boundaryAsset.url,
      fetcher,
    ).catch((error) => {
      nationalBoundaryPromise = null
      throw error
    })
  }

  return nationalBoundaryPromise
}

export function loadStateBoundary(stateId: StateId, fetcher: Fetcher = fetch) {
  const normalizedId = stateId.toUpperCase()
  const existing = stateBoundaryPromises.get(normalizedId)
  if (existing) return existing

  const config = getStateGeographyConfig(normalizedId)
  if (!config) return Promise.reject(new Error(`Unsupported contiguous state: ${stateId}`))

  const promise = config.boundaryAsset.kind === 'geojson'
    ? fetchJson<GeoBoundaryFeatureCollection>(config.boundaryAsset.url, fetcher)
    : loadNationalBoundary(fetcher).then((nationalBoundary) => {
        const feature = findStateFeature(nationalBoundary, normalizedId)
        if (!feature) throw new Error(`State ${normalizedId} is missing from national boundary data`)
        return stateFeatureCollection(feature)
      })

  stateBoundaryPromises.set(normalizedId, promise)
  promise.catch(() => stateBoundaryPromises.delete(normalizedId))
  return promise
}

/** County data is intentionally fetched only after entering a supported state detail view. */
export function loadStateCounties(
  config: GeographyConfig,
  fetcher: Fetcher = fetch,
): Promise<CountyFeatureCollection | null> {
  if (!config.countyAsset) return Promise.resolve(null)
  return fetchJson<CountyFeatureCollection>(config.countyAsset.url, fetcher)
}

export function loadElevationGrid(config: GeographyConfig, fetcher: Fetcher = fetch) {
  const url = config.terrainAsset.url
  const existing = terrainPromises.get(url)
  if (existing) return existing

  const promise = fetchJson<ElevationGrid>(url, fetcher)
  terrainPromises.set(url, promise)
  promise.catch(() => terrainPromises.delete(url))
  return promise
}
