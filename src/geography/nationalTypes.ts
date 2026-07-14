import type { LightningEvent } from '../types/lightning'

export type GeographicPosition = [longitude: number, latitude: number]
export type GeographicRing = GeographicPosition[]
export type GeographicPolygon = GeographicRing[]

export interface NationalStateGeometry {
  type: 'Polygon' | 'MultiPolygon'
  coordinates: GeographicPolygon | GeographicPolygon[]
}

export interface NationalStateFeature {
  type: 'Feature'
  id?: string | number
  properties: Record<string, unknown>
  geometry: NationalStateGeometry
}

export interface NationalStateFeatureCollection {
  type: 'FeatureCollection'
  features: NationalStateFeature[]
}

export interface GeographicProjection {
  project(position: GeographicPosition): [x: number, northing: number]
  unproject(position: [x: number, northing: number]): GeographicPosition
}

export type TerrainElevationSampler = (
  longitude: number,
  latitude: number,
) => number

export type NationalActivityWindowMinutes = 5 | 15 | 60

export interface NationalStateActivity {
  stateId: string
  stateName: string
  flashes5m: number
  flashes15m: number
  flashes60m: number
  latestFlashTimestamp: string | null
}

export interface NationalStateSelection {
  id: string
  name: string
  feature: NationalStateFeature
  activity: NationalStateActivity
}

export interface NationalCloudCell {
  id: string
  longitude: number
  latitude: number
  count: number
  intensity: number
}

export type StateFeatureAccessor = (feature: NationalStateFeature) => string

export interface NationalEventFrame {
  events: LightningEvent[]
  sampleTimeMs: number
}

export interface NationalOverviewRenderConfig {
  activityWindowMinutes: NationalActivityWindowMinutes
  terrainVerticalScale: number
  maximumTerrainTriangleEdge: number
  maximumVisibleFlashes: number
  maximumCloudCells: number
  cloudsEnabled: boolean
  stateBoundaryOpacity: number
  stateBoundaryHoverOpacity: number
  terrainSurfaceOffset: number
}

export const DEFAULT_NATIONAL_OVERVIEW_CONFIG: NationalOverviewRenderConfig = {
  activityWindowMinutes: 15,
  terrainVerticalScale: 0.000032,
  maximumTerrainTriangleEdge: 0.48,
  maximumVisibleFlashes: 72,
  maximumCloudCells: 10,
  cloudsEnabled: true,
  stateBoundaryOpacity: 0.2,
  stateBoundaryHoverOpacity: 0.58,
  terrainSurfaceOffset: 0.006,
}
