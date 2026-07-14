import type {
  CountyFeatureCollection,
  GeoBoundaryFeatureCollection,
  GeoBounds,
  GeoPosition,
} from '../types/geo'

export type GeographicViewLevel = 'national' | 'state'
export type StateId = string

export interface GeographicProjection {
  centerLongitude: number
  centerLatitude: number
  scale: number
  bounds: GeoBounds
}

export interface FitBoundaryProjection {
  mode: 'fit-boundary'
  targetSpan: number
  padding: number
}

export interface FixedProjection extends GeographicProjection {
  mode: 'fixed'
}

export type ProjectionDefinition = FixedProjection | FitBoundaryProjection

export interface GeographicCameraPreset {
  position: [number, number, number]
  target: [number, number, number]
  fov: number
  defaultZoom: number
  minimumDistance: number
  maximumDistance: number
  panBounds: {
    x: number
    yMinimum: number
    yMaximum: number
    z: number
  }
}

export interface MajorCityLabel {
  name: string
  position: GeoPosition
}

export interface BoundaryAsset {
  kind: 'geojson' | 'national-feature'
  url: string
  stateId?: StateId
  resolution: 'coarse' | 'detailed'
}

export interface TerrainAsset {
  kind: 'elevation-grid'
  url: string
  resolution: 'coarse' | 'detailed'
  verticalExaggeration: number
}

export interface CountyAsset {
  kind: 'geojson'
  url: string
}

export interface GeographyConfig {
  id: 'USA' | StateId
  name: string
  level: GeographicViewLevel
  stateFips: string | null
  bounds: GeoBounds | null
  projection: ProjectionDefinition
  boundaryAsset: BoundaryAsset
  terrainAsset: TerrainAsset
  countyAsset: CountyAsset | null
  defaultCamera: GeographicCameraPreset
  majorCities: MajorCityLabel[]
  weatherBufferKm: number
}

export interface ResolvedGeographyConfig extends Omit<GeographyConfig, 'bounds' | 'projection'> {
  bounds: GeoBounds
  projection: FixedProjection
}

export interface ElevationGrid {
  schemaVersion: 1
  source: string
  sourceUrl: string
  attribution: string
  generatedAt: string
  bounds: GeoBounds
  width: number
  height: number
  minElevationMeters: number
  maxElevationMeters: number
  elevations: number[]
}

export type BoundaryCollection = GeoBoundaryFeatureCollection
export type CountyCollection = CountyFeatureCollection
