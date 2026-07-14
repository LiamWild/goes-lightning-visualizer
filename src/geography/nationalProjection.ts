import * as THREE from 'three'
import type {
  GeographicPosition,
  GeographicProjection,
  TerrainElevationSampler,
} from './nationalTypes'

const DEGREES_TO_RADIANS = Math.PI / 180
const RADIANS_TO_DEGREES = 180 / Math.PI

export const PROCEDURAL_US_TERRAIN_NOTICE = [
  'The default relief is a geographically informed procedural approximation.',
  'It is not a digital elevation model and must not be presented as measured terrain.',
  'Provide a TerrainElevationSampler backed by a published DEM for geographic elevation.',
].join(' ')

interface AlbersProjectionOptions {
  standardParallels?: [number, number]
  centralMeridian?: number
  latitudeOfOrigin?: number
  scale?: number
}

/**
 * Albers equal-area projection tuned for the contiguous United States. This keeps
 * state proportions stable without coupling the national renderer to Florida's
 * equirectangular scene projection.
 */
export function createContiguousUSProjection(
  options: AlbersProjectionOptions = {},
): GeographicProjection {
  const [firstParallel, secondParallel] = options.standardParallels ?? [29.5, 45.5]
  const centralMeridian = (options.centralMeridian ?? -96) * DEGREES_TO_RADIANS
  const latitudeOfOrigin = (options.latitudeOfOrigin ?? 37.5) * DEGREES_TO_RADIANS
  const scale = options.scale ?? 8.3
  const first = firstParallel * DEGREES_TO_RADIANS
  const second = secondParallel * DEGREES_TO_RADIANS
  const n = 0.5 * (Math.sin(first) + Math.sin(second))
  const c = Math.cos(first) ** 2 + 2 * n * Math.sin(first)
  const rhoOrigin = Math.sqrt(c - 2 * n * Math.sin(latitudeOfOrigin)) / n

  return {
    project([longitude, latitude]) {
      const lambda = longitude * DEGREES_TO_RADIANS
      const phi = latitude * DEGREES_TO_RADIANS
      const theta = n * (lambda - centralMeridian)
      const rho = Math.sqrt(Math.max(0, c - 2 * n * Math.sin(phi))) / n
      return [
        scale * rho * Math.sin(theta),
        scale * (rhoOrigin - rho * Math.cos(theta)),
      ]
    },
    unproject([x, northing]) {
      const localX = x / scale
      const localY = northing / scale
      const signedRho = Math.sign(n) * Math.hypot(localX, rhoOrigin - localY)
      const theta = Math.atan2(localX, rhoOrigin - localY)
      const phi = Math.asin(THREE.MathUtils.clamp(
        (c - (signedRho * n) ** 2) / (2 * n),
        -1,
        1,
      ))
      const lambda = centralMeridian + theta / n
      return [lambda * RADIANS_TO_DEGREES, phi * RADIANS_TO_DEGREES]
    },
  }
}

function gaussian(value: number, center: number, width: number) {
  return Math.exp(-0.5 * ((value - center) / width) ** 2)
}

/**
 * Provides restrained, coordinate-stable relief until a real DEM adapter is
 * supplied. Large-scale western ranges and the Appalachians are approximated;
 * no individual summit, valley, or elevation value should be considered real.
 */
export const proceduralContiguousUSElevation: TerrainElevationSampler = (
  longitude,
  latitude,
) => {
  const westernPlateau = THREE.MathUtils.clamp((-101 - longitude) / 20, 0, 1) * 720
  const rockiesAxis = -110.5 + (latitude - 38) * 0.12
  const rockies = 2_250
    * gaussian(longitude, rockiesAxis, 2.7)
    * gaussian(latitude, 40, 7.8)
  const sierras = 1_520
    * gaussian(longitude, -119.2, 1.15)
    * gaussian(latitude, 37.4, 3.2)
  const cascades = 1_260
    * gaussian(longitude, -121.8, 0.95)
    * gaussian(latitude, 45.2, 2.8)
  const appalachianAxis = -84 + (latitude - 33) * 0.72
  const appalachians = 680
    * gaussian(longitude, appalachianAxis, 1.55)
    * gaussian(latitude, 38.2, 5.4)
  const coordinateTexture = (
    Math.sin((longitude + 126) * 2.15)
    * Math.sin((latitude - 23) * 2.7)
    + Math.sin((longitude + latitude) * 4.1) * 0.45
  )
  const texturedRelief = Math.max(0, coordinateTexture) * (85 + westernPlateau * 0.16)

  return THREE.MathUtils.clamp(
    28 + westernPlateau + rockies + sierras + cascades + appalachians + texturedRelief,
    0,
    4_250,
  )
}

export function geographicToNationalScene(
  position: GeographicPosition,
  projection: GeographicProjection,
  elevationSampler: TerrainElevationSampler = proceduralContiguousUSElevation,
  verticalScale = 0.000032,
): [number, number, number] {
  const [x, northing] = projection.project(position)
  return [
    x,
    Math.max(0, elevationSampler(position[0], position[1])) * verticalScale,
    -northing,
  ]
}
