import type {
  GeoBoundaryFeature,
  GeoBoundaryFeatureCollection,
  GeoBoundaryGeometry,
  GeoBounds,
  GeoPolygon,
  GeoPosition,
} from '../types/geo'
import type { GeographicProjection } from '../geography/types'
import type { Point3 } from '../types/lightning'

const DEGREES_TO_RADIANS = Math.PI / 180

export function geometryPolygons(geometry: GeoBoundaryGeometry): GeoPolygon[] {
  return geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates
}

export function projectGeographicCoordinate(
  [longitude, latitude]: GeoPosition,
  projection: Pick<GeographicProjection, 'centerLongitude' | 'centerLatitude' | 'scale'>,
): [number, number] {
  const longitudeCorrection = Math.cos(projection.centerLatitude * DEGREES_TO_RADIANS)

  return [
    (longitude - projection.centerLongitude) * longitudeCorrection * projection.scale,
    (latitude - projection.centerLatitude) * projection.scale,
  ]
}

export function unprojectGeographicCoordinate(
  [x, y]: [number, number],
  projection: Pick<GeographicProjection, 'centerLongitude' | 'centerLatitude' | 'scale'>,
): GeoPosition {
  const longitudeCorrection = Math.cos(projection.centerLatitude * DEGREES_TO_RADIANS)

  return [
    x / (longitudeCorrection * projection.scale) + projection.centerLongitude,
    y / projection.scale + projection.centerLatitude,
  ]
}

export function geographicPositionToScene(
  geoPoint: GeoPosition,
  projection: GeographicProjection,
  surfaceY = 0.025,
): Point3 {
  const [x, northing] = projectGeographicCoordinate(geoPoint, projection)
  return [x, surfaceY, -northing]
}

export function scenePositionToGeographic(
  [x, , z]: Point3,
  projection: GeographicProjection,
): GeoPosition {
  return unprojectGeographicCoordinate([x, -z], projection)
}

export function isPointInRing([x, y]: GeoPosition, ring: GeoPosition[]) {
  let inside = false

  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const [xi, yi] = ring[i]
    const [xj, yj] = ring[j]
    const crossesRay = yi > y !== yj > y

    if (!crossesRay) continue

    const edgeX = ((xj - xi) * (y - yi)) / (yj - yi) + xi
    if (x < edgeX) inside = !inside
  }

  return inside
}

export function isGeoPointInFeature(point: GeoPosition, feature: GeoBoundaryFeature) {
  return geometryPolygons(feature.geometry).some(([outer, ...holes]) => (
    isPointInRing(point, outer) && !holes.some((hole) => isPointInRing(point, hole))
  ))
}

export function isGeoPointInBoundary(
  point: GeoPosition,
  boundary: GeoBoundaryFeatureCollection,
) {
  return boundary.features.some((feature) => isGeoPointInFeature(point, feature))
}

export function calculateGeometryBounds(
  boundary: GeoBoundaryFeatureCollection,
): GeoBounds {
  const bounds: GeoBounds = {
    minLongitude: Number.POSITIVE_INFINITY,
    maxLongitude: Number.NEGATIVE_INFINITY,
    minLatitude: Number.POSITIVE_INFINITY,
    maxLatitude: Number.NEGATIVE_INFINITY,
  }

  boundary.features.forEach((feature) => {
    geometryPolygons(feature.geometry).forEach((polygon) => {
      polygon.forEach((ring) => {
        ring.forEach(([longitude, latitude]) => {
          bounds.minLongitude = Math.min(bounds.minLongitude, longitude)
          bounds.maxLongitude = Math.max(bounds.maxLongitude, longitude)
          bounds.minLatitude = Math.min(bounds.minLatitude, latitude)
          bounds.maxLatitude = Math.max(bounds.maxLatitude, latitude)
        })
      })
    })
  })

  if (!Number.isFinite(bounds.minLongitude)) {
    throw new Error('Cannot calculate bounds for an empty geographic boundary')
  }

  return bounds
}

export function padGeographicBounds(bounds: GeoBounds, fraction: number): GeoBounds {
  const longitudePadding = (bounds.maxLongitude - bounds.minLongitude) * fraction
  const latitudePadding = (bounds.maxLatitude - bounds.minLatitude) * fraction

  return {
    minLongitude: bounds.minLongitude - longitudePadding,
    maxLongitude: bounds.maxLongitude + longitudePadding,
    minLatitude: bounds.minLatitude - latitudePadding,
    maxLatitude: bounds.maxLatitude + latitudePadding,
  }
}

export function createFittedProjection(
  bounds: GeoBounds,
  targetSpan = 8,
  padding = 0.04,
): GeographicProjection {
  const paddedBounds = padGeographicBounds(bounds, padding)
  const centerLongitude = (paddedBounds.minLongitude + paddedBounds.maxLongitude) / 2
  const centerLatitude = (paddedBounds.minLatitude + paddedBounds.maxLatitude) / 2
  const longitudeCorrection = Math.cos(centerLatitude * DEGREES_TO_RADIANS)
  const width = (paddedBounds.maxLongitude - paddedBounds.minLongitude) * longitudeCorrection
  const height = paddedBounds.maxLatitude - paddedBounds.minLatitude

  return {
    centerLongitude,
    centerLatitude,
    scale: targetSpan / Math.max(width, height),
    bounds: paddedBounds,
  }
}

export function createRandomGeoPosition(
  boundary: GeoBoundaryFeatureCollection,
  bounds = calculateGeometryBounds(boundary),
  attempts = 250,
): GeoPosition | null {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const point: GeoPosition = [
      bounds.minLongitude + Math.random() * (bounds.maxLongitude - bounds.minLongitude),
      bounds.minLatitude + Math.random() * (bounds.maxLatitude - bounds.minLatitude),
    ]

    if (isGeoPointInBoundary(point, boundary)) return point
  }

  return null
}
