export type GeoPosition = [number, number]
export type GeoLinearRing = GeoPosition[]
export type GeoPolygon = GeoLinearRing[]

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
