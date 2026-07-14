import type { GeoBoundaryFeatureCollection, GeoPosition } from '../types/geo'
import type { Point3 } from '../types/lightning'
import { FLORIDA_PROJECTION } from '../geography/geographyConfig'
import {
  createRandomGeoPosition,
  geographicPositionToScene,
  isGeoPointInBoundary,
  projectGeographicCoordinate,
  scenePositionToGeographic,
} from './geographyGeometry'

export function projectFloridaCoordinate([longitude, latitude]: GeoPosition): [number, number] {
  return projectGeographicCoordinate([longitude, latitude], FLORIDA_PROJECTION)
}

export function isGeoPointInFlorida(point: GeoPosition, boundary: GeoBoundaryFeatureCollection) {
  return isGeoPointInBoundary(point, boundary)
}

export function createRandomFloridaGeoPosition(boundary: GeoBoundaryFeatureCollection): GeoPosition {
  return createRandomGeoPosition(boundary, FLORIDA_PROJECTION.bounds) ?? [-81.5158, 27.6648]
}

export function geoPositionToScene(geoPoint: GeoPosition): Point3 {
  return geographicPositionToScene(geoPoint, FLORIDA_PROJECTION, 0.025)
}

export function scenePositionToGeo([x, , z]: Point3): GeoPosition {
  return scenePositionToGeographic([x, 0, z], FLORIDA_PROJECTION)
}
