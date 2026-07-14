import { VISUAL_CONFIG } from '../config/visualConfig'
import type { FloridaFeatureCollection, GeoLinearRing, GeoPosition } from '../types/geo'
import type { Point3 } from '../types/lightning'

export function projectFloridaCoordinate([longitude, latitude]: GeoPosition): [number, number] {
  const { centerLongitude, centerLatitude, scale } = VISUAL_CONFIG.projection
  const longitudeCorrection = Math.cos(centerLatitude * Math.PI / 180)

  return [
    (longitude - centerLongitude) * longitudeCorrection * scale,
    (latitude - centerLatitude) * scale,
  ]
}

function isPointInRing([x, y]: GeoPosition, ring: GeoLinearRing) {
  let inside = false

  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const [xi, yi] = ring[i]
    const [xj, yj] = ring[j]
    const crossesRay = yi > y !== yj > y
    const edgeX = ((xj - xi) * (y - yi)) / (yj - yi) + xi

    if (crossesRay && x < edgeX) inside = !inside
  }

  return inside
}

export function isGeoPointInFlorida(point: GeoPosition, boundary: FloridaFeatureCollection) {
  return boundary.features[0].geometry.coordinates.some(([outer, ...holes]) => (
    isPointInRing(point, outer) && !holes.some((hole) => isPointInRing(point, hole))
  ))
}

export function createRandomFloridaGeoPosition(boundary: FloridaFeatureCollection): GeoPosition {
  const { bounds } = VISUAL_CONFIG.projection

  for (let attempt = 0; attempt < 200; attempt += 1) {
    const longitude = bounds.minLongitude
      + Math.random() * (bounds.maxLongitude - bounds.minLongitude)
    const latitude = bounds.minLatitude
      + Math.random() * (bounds.maxLatitude - bounds.minLatitude)
    const geoPoint: GeoPosition = [longitude, latitude]

    if (isGeoPointInFlorida(geoPoint, boundary)) return geoPoint
  }

  return [-81.5158, 27.6648]
}

export function geoPositionToScene(geoPoint: GeoPosition): Point3 {
  const [x, y] = projectFloridaCoordinate(geoPoint)
  return [x, VISUAL_CONFIG.florida.strikeSurfaceY, -y]
}

export function scenePositionToGeo([x, , z]: Point3): GeoPosition {
  const { centerLongitude, centerLatitude, scale } = VISUAL_CONFIG.projection
  const longitudeCorrection = Math.cos(centerLatitude * Math.PI / 180)

  return [
    x / (longitudeCorrection * scale) + centerLongitude,
    -z / scale + centerLatitude,
  ]
}
