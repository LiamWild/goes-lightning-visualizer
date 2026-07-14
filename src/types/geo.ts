export type GeoPosition = [number, number]
export type GeoLinearRing = GeoPosition[]
export type GeoPolygon = GeoLinearRing[]

export interface GeoBounds {
  minLongitude: number
  maxLongitude: number
  minLatitude: number
  maxLatitude: number
}

export interface GeoPolygonGeometry {
  type: 'Polygon'
  coordinates: GeoPolygon
}

export interface GeoMultiPolygonGeometry {
  type: 'MultiPolygon'
  coordinates: GeoPolygon[]
}

export type GeoBoundaryGeometry = GeoPolygonGeometry | GeoMultiPolygonGeometry

export interface GeoBoundaryFeature<Properties = unknown> {
  type: 'Feature'
  properties: Properties
  geometry: GeoBoundaryGeometry
}

export interface GeoBoundaryFeatureCollection<
  Feature extends GeoBoundaryFeature = GeoBoundaryFeature,
> {
  type: 'FeatureCollection'
  name?: string
  source?: string
  features: Feature[]
}

export interface StateFeatureProperties {
  [key: string]: string | undefined
  GEOID: string
  STATE: string
  STUSAB: string
  NAME: string
  BASENAME: string
  AREALAND: string
  AREAWATER: string
  CENTLAT?: string
  CENTLON?: string
}

export type StateFeature = GeoBoundaryFeature<StateFeatureProperties>
export type StateFeatureCollection = GeoBoundaryFeatureCollection<StateFeature>

export interface CountyFeatureProperties {
  GEOID: string
  BASENAME: string
  NAME: string
  AREALAND: string
  AREAWATER: string
}

export interface CountyFeature {
  type: 'Feature'
  properties: CountyFeatureProperties
  geometry: {
    type: 'Polygon'
    coordinates: GeoPolygon
  } | {
    type: 'MultiPolygon'
    coordinates: GeoPolygon[]
  }
}

export interface CountyFeatureCollection {
  type: 'FeatureCollection'
  features: CountyFeature[]
}

export interface FloridaFeatureCollection {
  type: 'FeatureCollection'
  name: string
  source: string
  features: [{
    type: 'Feature'
    properties: {
      STATEFP: '12'
      STUSPS: 'FL'
      NAME: 'Florida'
    }
    geometry: {
      type: 'MultiPolygon'
      coordinates: GeoPolygon[]
    }
  }]
}
