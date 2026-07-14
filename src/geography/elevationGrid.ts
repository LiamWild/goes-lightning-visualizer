import type { GeoPosition } from '../types/geo'
import type { ElevationGrid } from './types'

function clamp(value: number, minimum: number, maximum: number) {
  return Math.min(maximum, Math.max(minimum, value))
}

export function sampleElevationMeters(grid: ElevationGrid, [longitude, latitude]: GeoPosition) {
  const longitudeProgress = (
    (longitude - grid.bounds.minLongitude)
    / (grid.bounds.maxLongitude - grid.bounds.minLongitude)
  )
  const latitudeProgress = (
    (grid.bounds.maxLatitude - latitude)
    / (grid.bounds.maxLatitude - grid.bounds.minLatitude)
  )
  const x = clamp(longitudeProgress, 0, 1) * (grid.width - 1)
  const y = clamp(latitudeProgress, 0, 1) * (grid.height - 1)
  const x0 = Math.floor(x)
  const y0 = Math.floor(y)
  const x1 = Math.min(grid.width - 1, x0 + 1)
  const y1 = Math.min(grid.height - 1, y0 + 1)
  const tx = x - x0
  const ty = y - y0
  const at = (column: number, row: number) => grid.elevations[row * grid.width + column] ?? 0
  const north = at(x0, y0) * (1 - tx) + at(x1, y0) * tx
  const south = at(x0, y1) * (1 - tx) + at(x1, y1) * tx

  return north * (1 - ty) + south * ty
}

export function sampleTerrainHeight(
  grid: ElevationGrid,
  position: GeoPosition,
  verticalExaggeration: number,
) {
  return Math.max(0, sampleElevationMeters(grid, position)) * verticalExaggeration
}
