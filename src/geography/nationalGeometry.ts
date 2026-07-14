import * as THREE from 'three'
import { TessellateModifier } from 'three/examples/jsm/modifiers/TessellateModifier.js'
import type {
  GeographicPolygon,
  GeographicProjection,
  GeographicRing,
  NationalStateFeature,
  TerrainElevationSampler,
} from './nationalTypes'

const EXCLUDED_POSTAL_CODES = new Set(['AK', 'HI', 'PR', 'GU', 'VI', 'AS', 'MP'])
const EXCLUDED_FIPS = new Set(['02', '15', '60', '66', '69', '72', '78'])

export function defaultStateId(feature: NationalStateFeature) {
  const value = feature.properties.STUSPS
    ?? feature.properties.STUSAB
    ?? feature.properties.postal
    ?? feature.properties.STATEFP
    ?? feature.properties.STATE
    ?? feature.properties.GEOID
    ?? feature.id
    ?? feature.properties.NAME
    ?? feature.properties.name
  return String(value ?? '')
}

export function defaultStateName(feature: NationalStateFeature) {
  const value = feature.properties.NAME
    ?? feature.properties.name
    ?? feature.properties.state
    ?? feature.properties.STUSPS
    ?? feature.id
  return String(value ?? 'Unknown state')
}

export function isContiguousState(feature: NationalStateFeature) {
  const postal = String(
    feature.properties.STUSPS
      ?? feature.properties.STUSAB
      ?? feature.properties.postal
      ?? '',
  ).toUpperCase()
  const rawFips = feature.properties.STATEFP
    ?? feature.properties.STATE
    ?? feature.properties.GEOID
    ?? feature.id
  const fips = rawFips === undefined ? '' : String(rawFips).padStart(2, '0')
  return !EXCLUDED_POSTAL_CODES.has(postal) && !EXCLUDED_FIPS.has(fips)
}

export function statePolygons(feature: NationalStateFeature): GeographicPolygon[] {
  return feature.geometry.type === 'Polygon'
    ? [feature.geometry.coordinates as GeographicPolygon]
    : feature.geometry.coordinates as GeographicPolygon[]
}

function ringToPath(ring: GeographicRing, projection: GeographicProjection) {
  const path = new THREE.Path()
  const [first, ...rest] = ring.map((position) => projection.project(position))
  if (!first) return path
  path.moveTo(first[0], first[1])
  rest.forEach(([x, y]) => path.lineTo(x, y))
  path.closePath()
  return path
}

export function stateFeatureToShapes(
  feature: NationalStateFeature,
  projection: GeographicProjection,
) {
  return statePolygons(feature).map(([outer, ...holes]) => {
    const shape = new THREE.Shape()
    const outerPath = ringToPath(outer, projection)
    shape.curves = outerPath.curves
    shape.currentPoint.copy(outerPath.currentPoint)
    holes.forEach((hole) => shape.holes.push(ringToPath(hole, projection)))
    return shape
  })
}

function applyElevationToTerrainGeometry(
  geometry: THREE.BufferGeometry,
  projection: GeographicProjection,
  elevationSampler: TerrainElevationSampler,
  verticalScale: number,
  maximumTriangleEdge: number,
) {
  const positions = geometry.getAttribute('position')
  const sampleHeightAtScenePosition = (x: number, y: number) => {
    const [longitude, latitude] = projection.unproject([x, y])
    return Math.max(0, elevationSampler(longitude, latitude)) * verticalScale
  }
  for (let index = 0; index < positions.count; index += 1) {
    positions.setZ(index, sampleHeightAtScenePosition(
      positions.getX(index),
      positions.getY(index),
    ))
  }
  positions.needsUpdate = true

  // Derive normals directly from the sampled elevation field. Polygon
  // triangulation can contain long internal diagonals; face-based normals make
  // those diagonals visible even when the underlying height field is smooth.
  const normalSampleStep = THREE.MathUtils.clamp(maximumTriangleEdge * 0.2, 0.008, 0.04)
  const normals = new Float32Array(positions.count * 3)
  const normal = new THREE.Vector3()
  for (let index = 0; index < positions.count; index += 1) {
    const x = positions.getX(index)
    const y = positions.getY(index)
    const heightLeft = sampleHeightAtScenePosition(x - normalSampleStep, y)
    const heightRight = sampleHeightAtScenePosition(x + normalSampleStep, y)
    const heightDown = sampleHeightAtScenePosition(x, y - normalSampleStep)
    const heightUp = sampleHeightAtScenePosition(x, y + normalSampleStep)
    normal.set(
      -(heightRight - heightLeft) / (2 * normalSampleStep),
      -(heightUp - heightDown) / (2 * normalSampleStep),
      1,
    ).normalize()
    normals[index * 3] = normal.x
    normals[index * 3 + 1] = normal.y
    normals[index * 3 + 2] = normal.z
  }
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3))
  geometry.computeBoundingBox()
  geometry.computeBoundingSphere()
  return geometry
}

function createRegularGridStateGeometry(
  feature: NationalStateFeature,
  projection: GeographicProjection,
  maximumTriangleEdge: number,
) {
  const bounds = new THREE.Box2()
  statePolygons(feature).forEach((polygon) => {
    polygon.forEach((ring) => {
      ring.forEach((position) => {
        const [x, y] = projection.project(position)
        bounds.expandByPoint(new THREE.Vector2(x, y))
      })
    })
  })

  const size = bounds.getSize(new THREE.Vector2())
  const targetCellSize = THREE.MathUtils.clamp(maximumTriangleEdge * 0.32, 0.035, 0.08)
  const columns = Math.max(1, Math.ceil(size.x / targetCellSize))
  const rows = Math.max(1, Math.ceil(size.y / targetCellSize))
  const stepX = size.x / columns
  const stepY = size.y / rows
  const vertices: number[] = []

  const appendTriangle = (
    first: readonly [number, number],
    second: readonly [number, number],
    third: readonly [number, number],
  ) => {
    const centerX = (first[0] + second[0] + third[0]) / 3
    const centerY = (first[1] + second[1] + third[1]) / 3
    const [longitude, latitude] = projection.unproject([centerX, centerY])
    if (!pointInState(longitude, latitude, feature)) return
    vertices.push(
      first[0], first[1], 0,
      second[0], second[1], 0,
      third[0], third[1], 0,
    )
  }

  for (let row = 0; row < rows; row += 1) {
    const y0 = bounds.min.y + row * stepY
    const y1 = row === rows - 1 ? bounds.max.y : y0 + stepY
    for (let column = 0; column < columns; column += 1) {
      const x0 = bounds.min.x + column * stepX
      const x1 = column === columns - 1 ? bounds.max.x : x0 + stepX
      const lowerLeft = [x0, y0] as const
      const lowerRight = [x1, y0] as const
      const upperRight = [x1, y1] as const
      const upperLeft = [x0, y1] as const
      appendTriangle(lowerLeft, lowerRight, upperRight)
      appendTriangle(lowerLeft, upperRight, upperLeft)
    }
  }

  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3))
  return geometry
}

export function createStateTerrainGeometry(
  feature: NationalStateFeature,
  projection: GeographicProjection,
  elevationSampler: TerrainElevationSampler,
  verticalScale: number,
  maximumTriangleEdge = 0.48,
) {
  // A regular geographic grid gives detailed state views stable topology and
  // consistent terrain sampling. Tessellating a complex coastal ShapeGeometry
  // can introduce thin cracks along its original long diagonals.
  if (maximumTriangleEdge <= 0.3) {
    return applyElevationToTerrainGeometry(
      createRegularGridStateGeometry(feature, projection, maximumTriangleEdge),
      projection,
      elevationSampler,
      verticalScale,
      maximumTriangleEdge,
    )
  }

  const shapes = stateFeatureToShapes(feature, projection)
  const flatGeometry = new THREE.ShapeGeometry(shapes)
  const tessellatedGeometry = new TessellateModifier(maximumTriangleEdge, 5).modify(flatGeometry)
  if (tessellatedGeometry !== flatGeometry) flatGeometry.dispose()
  // ShapeGeometry carries per-face normals and UVs. The terrain does not use
  // UVs, and normals are rebuilt from the elevation field below. Keep the
  // tessellated geometry non-indexed: welding a complex coastal polygon can
  // collapse very close but topologically distinct vertices into visible cracks.
  tessellatedGeometry.deleteAttribute('normal')
  tessellatedGeometry.deleteAttribute('uv')
  const geometry = tessellatedGeometry
  return applyElevationToTerrainGeometry(
    geometry,
    projection,
    elevationSampler,
    verticalScale,
    maximumTriangleEdge,
  )
}

export function createStateBoundaryPositions(
  feature: NationalStateFeature,
  projection: GeographicProjection,
  elevationSampler: TerrainElevationSampler,
  verticalScale: number,
  surfaceOffset = 0.006,
) {
  const vertices: number[] = []
  statePolygons(feature).forEach((polygon) => {
    polygon.forEach((ring) => {
      for (let index = 1; index < ring.length; index += 1) {
        const previous = ring[index - 1]
        const current = ring[index]
        const previousProjected = projection.project(previous)
        const currentProjected = projection.project(current)
        vertices.push(
          previousProjected[0],
          previousProjected[1],
          elevationSampler(previous[0], previous[1]) * verticalScale + surfaceOffset,
          currentProjected[0],
          currentProjected[1],
          elevationSampler(current[0], current[1]) * verticalScale + surfaceOffset,
        )
      }
    })
  })
  return new Float32Array(vertices)
}

function pointInRing(longitude: number, latitude: number, ring: GeographicRing) {
  let inside = false
  for (let index = 0, previous = ring.length - 1; index < ring.length; previous = index, index += 1) {
    const [currentX, currentY] = ring[index]
    const [previousX, previousY] = ring[previous]
    const crossesLatitude = currentY > latitude !== previousY > latitude
    const edgeLongitude = ((previousX - currentX) * (latitude - currentY))
      / (previousY - currentY) + currentX
    if (crossesLatitude && longitude < edgeLongitude) inside = !inside
  }
  return inside
}

export function pointInState(
  longitude: number,
  latitude: number,
  feature: NationalStateFeature,
) {
  return statePolygons(feature).some(([outer, ...holes]) => (
    pointInRing(longitude, latitude, outer)
    && !holes.some((hole) => pointInRing(longitude, latitude, hole))
  ))
}

export function featureBounds(feature: NationalStateFeature) {
  let minLongitude = Number.POSITIVE_INFINITY
  let maxLongitude = Number.NEGATIVE_INFINITY
  let minLatitude = Number.POSITIVE_INFINITY
  let maxLatitude = Number.NEGATIVE_INFINITY
  statePolygons(feature).forEach((polygon) => {
    polygon.forEach((ring) => {
      ring.forEach(([longitude, latitude]) => {
        minLongitude = Math.min(minLongitude, longitude)
        maxLongitude = Math.max(maxLongitude, longitude)
        minLatitude = Math.min(minLatitude, latitude)
        maxLatitude = Math.max(maxLatitude, latitude)
      })
    })
  })
  return { minLongitude, maxLongitude, minLatitude, maxLatitude }
}
