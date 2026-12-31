import type { GeoBoundaryFeatureCollection, GeoPosition } from '../types/geo'
import type { Point3 } from '../types/lightning'
import { FLORIDA_PROJECTION } from '../geography/geographyConfig'
import {
  createRandomGeoPosition,
  geographicPositionToScene,
  isGeoPointInBoundary,
} from './geographyGeometry'

export function isGeoPointInFlorida(point: GeoPosition, boundary: GeoBoundaryFeatureCollection) {
  return isGeoPointInBoundary(point, boundary)
}

export function createRandomFloridaGeoPosition(boundary: GeoBoundaryFeatureCollection): GeoPosition {
  return createRandomGeoPosition(boundary, FLORIDA_PROJECTION.bounds) ?? [-81.5158, 27.6648]
}

export function geoPositionToScene(geoPoint: GeoPosition): Point3 {
  return geographicPositionToScene(geoPoint, FLORIDA_PROJECTION, 0.025)
}
