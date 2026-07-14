import type { GeoBoundaryFeatureCollection, GeoPosition } from '../types/geo'
import type { LightningEvent, StormCellVisualState } from '../types/lightning'
import type { ElevationGrid, ResolvedGeographyConfig } from './types'
import { sampleTerrainHeight } from './elevationGrid'
import {
  geometryPolygons,
  geographicPositionToScene,
  isGeoPointInBoundary,
} from '../utils/geographyGeometry'

function isInsideBufferedBounds(
  [longitude, latitude]: GeoPosition,
  config: ResolvedGeographyConfig,
) {
  const latitudeMargin = config.weatherBufferKm / 111.32
  const longitudeMargin = config.weatherBufferKm
    / Math.max(1, 111.32 * Math.cos(latitude * Math.PI / 180))
  return longitude >= config.bounds.minLongitude - longitudeMargin
    && longitude <= config.bounds.maxLongitude + longitudeMargin
    && latitude >= config.bounds.minLatitude - latitudeMargin
    && latitude <= config.bounds.maxLatitude + latitudeMargin
}

function isInsideRegionBuffer(
  point: GeoPosition,
  boundary: GeoBoundaryFeatureCollection,
  config: ResolvedGeographyConfig,
) {
  if (isGeoPointInBoundary(point, boundary)) return true
  if (!isInsideBufferedBounds(point, config)) return false

  const [longitude, latitude] = point
  const latitudeScale = 111.32
  const longitudeScale = Math.max(1, 111.32 * Math.cos(latitude * Math.PI / 180))

  return boundary.features.some((feature) => geometryPolygons(feature.geometry).some((polygon) => (
    polygon.some((ring) => ring.some((start, index) => {
      const end = ring[(index + 1) % ring.length]
      const startX = (start[0] - longitude) * longitudeScale
      const startY = (start[1] - latitude) * latitudeScale
      const endX = (end[0] - longitude) * longitudeScale
      const endY = (end[1] - latitude) * latitudeScale
      const deltaX = endX - startX
      const deltaY = endY - startY
      const lengthSquared = deltaX * deltaX + deltaY * deltaY
      const amount = lengthSquared === 0
        ? 0
        : Math.min(1, Math.max(0, -(startX * deltaX + startY * deltaY) / lengthSquared))
      return Math.hypot(
        startX + deltaX * amount,
        startY + deltaY * amount,
      ) <= config.weatherBufferKm
    }))
  )))
}

export function filterEventsForRegion(
  events: LightningEvent[],
  boundary: GeoBoundaryFeatureCollection,
  config: ResolvedGeographyConfig,
) {
  return events.filter((event) => {
    const position: GeoPosition = [event.longitude, event.latitude]
    return isInsideRegionBuffer(position, boundary, config)
  })
}

export function projectEventsForRegion(
  events: LightningEvent[],
  config: ResolvedGeographyConfig,
  elevationGrid: ElevationGrid,
) {
  return events.map((event): LightningEvent => {
    const geoPosition: GeoPosition = [event.longitude, event.latitude]
    const terrainHeight = sampleTerrainHeight(
      elevationGrid,
      geoPosition,
      config.terrainAsset.verticalExaggeration,
    )
    return {
      ...event,
      position: geographicPositionToScene(
        geoPosition,
        config.projection,
        terrainHeight + 0.018,
      ),
    }
  })
}

export function projectCellsForRegion(
  cells: StormCellVisualState[],
  boundary: GeoBoundaryFeatureCollection,
  config: ResolvedGeographyConfig,
  elevationGrid: ElevationGrid,
) {
  return cells.flatMap((cell): StormCellVisualState[] => {
    if (cell.longitude === undefined || cell.latitude === undefined) return []
    const geoPosition: GeoPosition = [cell.longitude, cell.latitude]
    if (!isInsideRegionBuffer(geoPosition, boundary, config)) return []
    const terrainHeight = sampleTerrainHeight(
      elevationGrid,
      geoPosition,
      config.terrainAsset.verticalExaggeration,
    )
    return [{
      ...cell,
      position: geographicPositionToScene(
        geoPosition,
        config.projection,
        terrainHeight,
      ),
    }]
  })
}
