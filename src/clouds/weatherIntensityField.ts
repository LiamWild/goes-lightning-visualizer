import * as THREE from 'three'
import type { GeographicProjection } from '../geography/types'
import type { GeoBounds } from '../types/geo'
import type { LightningEvent } from '../types/lightning'
import { getLightningIntensity } from '../types/lightning'
import { projectGeographicCoordinate } from '../utils/geographyGeometry'

export type CloudFieldDebugMode = 'off' | 'raw' | 'smoothed' | 'mask'

export interface PointFieldObservation {
  longitude: number
  latitude: number
  timestampMs: number
  intensity: number
}

export interface PointWeatherFieldSource {
  kind: 'points'
  id: string
  observations: PointFieldObservation[]
  retentionMs: number
  decaySeconds: number
  weight?: number
}

/**
 * A future radar or satellite raster can use this source without changing the
 * cloud renderer. Values are expected in south-to-north row order.
 */
export interface RasterWeatherFieldSource {
  kind: 'raster'
  id: string
  bounds: GeoBounds
  width: number
  height: number
  values: ArrayLike<number>
  blend: 'replace' | 'supplement'
  weight?: number
}

export type WeatherFieldSource = PointWeatherFieldSource | RasterWeatherFieldSource

export interface WeatherFieldSettings {
  resolution: number
  smoothingPasses: number
  smoothingStrength: number
  threshold: number
  thresholdSoftness: number
  inputGain: number
}

export interface WeatherIntensityField {
  width: number
  height: number
  geographicBounds: GeoBounds
  sceneBounds: THREE.Box2
  sceneSize: THREE.Vector2
  raw: Float32Array
  smoothed: Float32Array
  mask: Float32Array
  scratch: Float32Array
  rawTexture: THREE.DataTexture
  smoothedTexture: THREE.DataTexture
  maskTexture: THREE.DataTexture
  rawPixels: Uint8Array
  smoothedPixels: Uint8Array
  maskPixels: Uint8Array
}

function createFieldTexture(pixels: Uint8Array, width: number, height: number) {
  const texture = new THREE.DataTexture(
    pixels,
    width,
    height,
    THREE.RedFormat,
    THREE.UnsignedByteType,
  )
  texture.minFilter = THREE.LinearFilter
  texture.magFilter = THREE.LinearFilter
  texture.wrapS = THREE.ClampToEdgeWrapping
  texture.wrapT = THREE.ClampToEdgeWrapping
  texture.generateMipmaps = false
  texture.colorSpace = THREE.NoColorSpace
  texture.unpackAlignment = 1
  texture.needsUpdate = true
  return texture
}

function sceneBoundsForProjection(bounds: GeoBounds, projection: GeographicProjection) {
  const corners = [
    projectGeographicCoordinate([bounds.minLongitude, bounds.minLatitude], projection),
    projectGeographicCoordinate([bounds.maxLongitude, bounds.minLatitude], projection),
    projectGeographicCoordinate([bounds.minLongitude, bounds.maxLatitude], projection),
    projectGeographicCoordinate([bounds.maxLongitude, bounds.maxLatitude], projection),
  ]
  const sceneBounds = new THREE.Box2()
  corners.forEach(([x, northing]) => sceneBounds.expandByPoint(new THREE.Vector2(x, -northing)))
  return sceneBounds
}

export function createWeatherIntensityField(
  geographicBounds: GeoBounds,
  projection: GeographicProjection,
  resolution: number,
): WeatherIntensityField {
  const sceneBounds = sceneBoundsForProjection(geographicBounds, projection)
  const sceneSize = sceneBounds.getSize(new THREE.Vector2())
  const aspect = Math.max(0.35, sceneSize.y / Math.max(sceneSize.x, 0.001))
  const width = Math.max(48, Math.round(resolution))
  const height = Math.max(48, Math.round(resolution * aspect))
  const length = width * height
  const raw = new Float32Array(length)
  const smoothed = new Float32Array(length)
  const mask = new Float32Array(length)
  const scratch = new Float32Array(length)
  const rawPixels = new Uint8Array(length)
  const smoothedPixels = new Uint8Array(length)
  const maskPixels = new Uint8Array(length)

  return {
    width,
    height,
    geographicBounds,
    sceneBounds,
    sceneSize,
    raw,
    smoothed,
    mask,
    scratch,
    rawTexture: createFieldTexture(rawPixels, width, height),
    smoothedTexture: createFieldTexture(smoothedPixels, width, height),
    maskTexture: createFieldTexture(maskPixels, width, height),
    rawPixels,
    smoothedPixels,
    maskPixels,
  }
}

export function disposeWeatherIntensityField(field: WeatherIntensityField) {
  field.rawTexture.dispose()
  field.smoothedTexture.dispose()
  field.maskTexture.dispose()
}

export function createLightningWeatherSource(
  events: LightningEvent[],
  retentionMs: number,
  decaySeconds: number,
): PointWeatherFieldSource {
  return {
    kind: 'points',
    id: 'lightning-observations',
    retentionMs,
    decaySeconds,
    observations: events.map((event) => ({
      longitude: event.longitude,
      latitude: event.latitude,
      timestampMs: event.createdAt,
      intensity: getLightningIntensity(event),
    })),
  }
}

function depositPoint(
  field: WeatherIntensityField,
  longitude: number,
  latitude: number,
  value: number,
) {
  if (![longitude, latitude, value].every(Number.isFinite) || value <= 0) return
  const bounds = field.geographicBounds
  const longitudeSpan = bounds.maxLongitude - bounds.minLongitude
  const latitudeSpan = bounds.maxLatitude - bounds.minLatitude
  if (longitudeSpan <= 0 || latitudeSpan <= 0) return
  const u = (longitude - bounds.minLongitude) / longitudeSpan
  const v = (latitude - bounds.minLatitude) / latitudeSpan
  if (u < 0 || u > 1 || v < 0 || v > 1) return

  const gridX = u * (field.width - 1)
  const gridY = v * (field.height - 1)
  const x0 = Math.floor(gridX)
  const y0 = Math.floor(gridY)
  const x1 = Math.min(field.width - 1, x0 + 1)
  const y1 = Math.min(field.height - 1, y0 + 1)
  const fractionX = gridX - x0
  const fractionY = gridY - y0

  field.raw[y0 * field.width + x0] += value * (1 - fractionX) * (1 - fractionY)
  field.raw[y0 * field.width + x1] += value * fractionX * (1 - fractionY)
  field.raw[y1 * field.width + x0] += value * (1 - fractionX) * fractionY
  field.raw[y1 * field.width + x1] += value * fractionX * fractionY
}

function sampleRaster(source: RasterWeatherFieldSource, longitude: number, latitude: number) {
  const longitudeSpan = source.bounds.maxLongitude - source.bounds.minLongitude
  const latitudeSpan = source.bounds.maxLatitude - source.bounds.minLatitude
  if (
    source.width <= 0
    || source.height <= 0
    || longitudeSpan <= 0
    || latitudeSpan <= 0
  ) return 0
  const u = (longitude - source.bounds.minLongitude) / longitudeSpan
  const v = (latitude - source.bounds.minLatitude) / latitudeSpan
  if (u < 0 || u > 1 || v < 0 || v > 1) return 0

  const x = THREE.MathUtils.clamp(Math.round(u * (source.width - 1)), 0, source.width - 1)
  const y = THREE.MathUtils.clamp(Math.round(v * (source.height - 1)), 0, source.height - 1)
  const value = Number(source.values[y * source.width + x])
  return Number.isFinite(value) ? THREE.MathUtils.clamp(value, 0, 1) : 0
}

function addRasterSource(field: WeatherIntensityField, source: RasterWeatherFieldSource) {
  const weight = Number.isFinite(source.weight) ? source.weight! : 1
  const bounds = field.geographicBounds
  for (let y = 0; y < field.height; y += 1) {
    const latitude = THREE.MathUtils.lerp(
      bounds.minLatitude,
      bounds.maxLatitude,
      y / Math.max(1, field.height - 1),
    )
    for (let x = 0; x < field.width; x += 1) {
      const longitude = THREE.MathUtils.lerp(
        bounds.minLongitude,
        bounds.maxLongitude,
        x / Math.max(1, field.width - 1),
      )
      const index = y * field.width + x
      const value = sampleRaster(source, longitude, latitude) * weight
      field.raw[index] = source.blend === 'replace' ? value : field.raw[index] + value
    }
  }
}

function blurField(
  source: Float32Array,
  destination: Float32Array,
  width: number,
  height: number,
  strength: number,
) {
  // Repeated 3x3 binomial passes turn sparse lightning deposits into a coherent cloud body.
  for (let y = 0; y < height; y += 1) {
    const previousY = Math.max(0, y - 1)
    const nextY = Math.min(height - 1, y + 1)
    for (let x = 0; x < width; x += 1) {
      const previousX = Math.max(0, x - 1)
      const nextX = Math.min(width - 1, x + 1)
      const index = y * width + x
      const center = source[index]
      const cross = source[y * width + previousX]
        + source[y * width + nextX]
        + source[previousY * width + x]
        + source[nextY * width + x]
      const diagonals = source[previousY * width + previousX]
        + source[previousY * width + nextX]
        + source[nextY * width + previousX]
        + source[nextY * width + nextX]
      const blurred = (center * 4 + cross * 2 + diagonals) / 16
      destination[index] = THREE.MathUtils.lerp(center, blurred, strength)
    }
  }
}

function smoothstep(edge0: number, edge1: number, value: number) {
  const normalized = THREE.MathUtils.clamp((value - edge0) / Math.max(0.0001, edge1 - edge0), 0, 1)
  return normalized * normalized * (3 - 2 * normalized)
}

export function updateWeatherIntensityField(
  field: WeatherIntensityField,
  sources: WeatherFieldSource[],
  sampleTime: number,
  settings: WeatherFieldSettings,
) {
  field.raw.fill(0)
  const normalizedSampleTime = Number.isFinite(sampleTime) ? sampleTime : 0
  const inputGain = Number.isFinite(settings.inputGain) ? Math.max(0, settings.inputGain) : 0
  const smoothingPasses = Number.isFinite(settings.smoothingPasses)
    ? Math.max(0, Math.floor(settings.smoothingPasses))
    : 0
  const smoothingStrength = Number.isFinite(settings.smoothingStrength)
    ? THREE.MathUtils.clamp(settings.smoothingStrength, 0, 1)
    : 0
  const threshold = Number.isFinite(settings.threshold)
    ? THREE.MathUtils.clamp(settings.threshold, 0, 1)
    : 0
  const thresholdSoftness = Number.isFinite(settings.thresholdSoftness)
    ? Math.max(0.0001, settings.thresholdSoftness)
    : 0.0001

  sources.forEach((source) => {
    if (source.kind === 'raster') {
      addRasterSource(field, source)
      return
    }

    const weight = Number.isFinite(source.weight) ? source.weight! : 1
    const retentionMs = Number.isFinite(source.retentionMs)
      ? Math.max(0, source.retentionMs)
      : 0
    const decaySeconds = Number.isFinite(source.decaySeconds)
      ? Math.max(1, source.decaySeconds)
      : 1
    source.observations.forEach((observation) => {
      if (
        ![
          observation.longitude,
          observation.latitude,
          observation.timestampMs,
          observation.intensity,
        ].every(Number.isFinite)
      ) return
      const ageMs = normalizedSampleTime - observation.timestampMs
      if (ageMs < 0 || ageMs > retentionMs) return
      const temporal = Math.exp(-(ageMs / 1000) / decaySeconds)
      depositPoint(
        field,
        observation.longitude,
        observation.latitude,
        observation.intensity * temporal * weight,
      )
    })
  })

  for (let index = 0; index < field.raw.length; index += 1) {
    const value = Number.isFinite(field.raw[index]) ? Math.max(0, field.raw[index]) : 0
    field.raw[index] = 1 - Math.exp(-value * inputGain)
  }

  field.smoothed.set(field.raw)
  let read = field.smoothed
  let write = field.scratch
  for (let pass = 0; pass < smoothingPasses; pass += 1) {
    blurField(read, write, field.width, field.height, smoothingStrength)
    const previousRead = read
    read = write
    write = previousRead
  }
  if (read !== field.smoothed) field.smoothed.set(read)

  for (let index = 0; index < field.raw.length; index += 1) {
    const raw = THREE.MathUtils.clamp(field.raw[index], 0, 1)
    const smoothed = THREE.MathUtils.clamp(field.smoothed[index], 0, 1)
    const mask = smoothstep(
      threshold,
      threshold + thresholdSoftness,
      smoothed,
    )
    field.mask[index] = mask
    field.rawPixels[index] = Math.round(raw * 255)
    field.smoothedPixels[index] = Math.round(smoothed * 255)
    field.maskPixels[index] = Math.round(mask * 255)
  }

  field.rawTexture.needsUpdate = true
  field.smoothedTexture.needsUpdate = true
  field.maskTexture.needsUpdate = true
}
