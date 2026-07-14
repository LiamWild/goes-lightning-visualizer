import { useEffect, useMemo, useRef, useState } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { VISUAL_CONFIG } from '../config/visualConfig'
import { FLORIDA_PROJECTION } from '../geography/geographyConfig'
import type { GeographicProjection } from '../geography/types'
import type { GOESCloudField } from '../live/useGOESCloudField'
import { getLightningIntensity, type LightningEvent, type StormCellVisualState } from '../types/lightning'
import { projectGeographicCoordinate } from '../utils/geographyGeometry'

interface CloudLayerProps {
  cells: StormCellVisualState[]
  events: LightningEvent[]
  sceneTime: number | null
  field: GOESCloudField | null
  projection?: GeographicProjection
}

interface RenderCloudField {
  key: string
  width: number
  height: number
  bounds: GOESCloudField['bounds']
  density: number[]
  topHeightMeters: number[]
}

const CLOUD_LAYERS = [
  { heightFactor: 0.42, opacityFactor: 1 },
  { heightFactor: 0.58, opacityFactor: 0.28 },
] as const

interface CloudPlaneResources {
  geometry: THREE.PlaneGeometry
  texture: THREE.DataTexture
  textureData: Uint8Array
}

const cloudVertexShader = `
  uniform sampler2D uCloudMap;
  uniform float uThickness;
  uniform float uVerticalScale;
  uniform float uLayerFactor;
  varying vec2 vUv;
  varying vec3 vWorldPosition;

  void main() {
    vUv = uv;
    vec4 cloudSample = texture2D(uCloudMap, uv);
    vec3 displaced = position;
    displaced.y += cloudSample.r * uThickness * (0.35 + uLayerFactor * 0.65);
    displaced.y += cloudSample.g * uVerticalScale * uLayerFactor;
    vec4 worldPosition = modelMatrix * vec4(displaced, 1.0);
    vWorldPosition = worldPosition.xyz;
    gl_Position = projectionMatrix * viewMatrix * worldPosition;
  }
`

const cloudFragmentShader = `
  uniform sampler2D uCloudMap;
  uniform vec3 uSlateColor;
  uniform vec3 uVioletColor;
  uniform vec3 uFlashColor;
  uniform float uOpacity;
  uniform float uThreshold;
  uniform float uLayerFactor;
  uniform vec3 uFlashPosition;
  uniform float uFlash;
  varying vec2 vUv;
  varying vec3 vWorldPosition;

  float cloudNoise(vec2 uv) {
    float broad = sin(uv.x * 43.0 + uv.y * 29.0 + uLayerFactor * 7.0);
    float fine = sin(uv.x * 91.0 - uv.y * 67.0 + uLayerFactor * 13.0);
    return 0.88 + broad * 0.07 + fine * 0.035;
  }

  void main() {
    vec4 cloudSample = texture2D(uCloudMap, vUv);
    float density = cloudSample.r;
    float body = smoothstep(uThreshold, min(1.0, uThreshold + 0.34), density);
    body *= cloudNoise(vUv);
    if (body < 0.006) discard;

    float flashDistance = distance(vWorldPosition.xz, uFlashPosition.xz);
    float localFlash = uFlash * exp(-flashDistance * flashDistance * 1.55);
    vec3 color = mix(uSlateColor, uVioletColor, 0.16 + density * 0.58);
    color = mix(color, uFlashColor, clamp(localFlash, 0.0, 0.86));
    float alpha = body * uOpacity * (1.0 + localFlash * 0.35);
    gl_FragColor = vec4(color, alpha);
  }
`

function createCloudPlaneResources(
  field: RenderCloudField,
  projection: GeographicProjection,
): CloudPlaneResources {
  const corners = [
    projectGeographicCoordinate([field.bounds.minLongitude, field.bounds.minLatitude], projection),
    projectGeographicCoordinate([field.bounds.maxLongitude, field.bounds.minLatitude], projection),
    projectGeographicCoordinate([field.bounds.minLongitude, field.bounds.maxLatitude], projection),
    projectGeographicCoordinate([field.bounds.maxLongitude, field.bounds.maxLatitude], projection),
  ]
  const xs = corners.map(([x]) => x)
  const zs = corners.map(([, northing]) => -northing)
  const minimumX = Math.min(...xs)
  const maximumX = Math.max(...xs)
  const minimumZ = Math.min(...zs)
  const maximumZ = Math.max(...zs)
  const geometry = new THREE.PlaneGeometry(
    maximumX - minimumX,
    maximumZ - minimumZ,
    Math.min(95, Math.max(1, field.width - 1)),
    Math.min(63, Math.max(1, field.height - 1)),
  )
  geometry.rotateX(-Math.PI / 2)
  geometry.translate(
    (minimumX + maximumX) / 2,
    0,
    (minimumZ + maximumZ) / 2,
  )

  const textureData = new Uint8Array(field.width * field.height * 4)
  const texture = new THREE.DataTexture(
    textureData,
    field.width,
    field.height,
    THREE.RGBAFormat,
    THREE.UnsignedByteType,
  )
  texture.minFilter = THREE.LinearFilter
  texture.magFilter = THREE.LinearFilter
  texture.wrapS = THREE.ClampToEdgeWrapping
  texture.wrapT = THREE.ClampToEdgeWrapping
  texture.generateMipmaps = false
  texture.needsUpdate = true

  return { geometry, texture, textureData }
}

function deriveCellField(
  cells: StormCellVisualState[],
  projection: GeographicProjection,
): RenderCloudField | null {
  if (cells.length === 0) return null
  const width = 56
  const height = 48
  const bounds = projection.bounds
  const density = new Array<number>(width * height).fill(0)
  const topHeightMeters = new Array<number>(width * height).fill(0)

  for (let row = 0; row < height; row += 1) {
    const latitude = THREE.MathUtils.lerp(
      bounds.maxLatitude,
      bounds.minLatitude,
      row / (height - 1),
    )
    for (let column = 0; column < width; column += 1) {
      const longitude = THREE.MathUtils.lerp(
        bounds.minLongitude,
        bounds.maxLongitude,
        column / (width - 1),
      )
      const [x, northing] = projectGeographicCoordinate([longitude, latitude], projection)
      const z = -northing
      let localDensity = 0
      let localHeight = 0

      cells.forEach((cell) => {
        const radius = Math.max(0.12, cell.radiusKm / 111.32 * projection.scale)
        const distance = Math.hypot(x - cell.position[0], z - cell.position[2])
        const contribution = Math.exp(-0.5 * (distance / (radius * 0.72)) ** 2)
          * THREE.MathUtils.clamp(cell.intensity, 0, 1)
        localDensity += contribution
        localHeight = Math.max(
          localHeight,
          THREE.MathUtils.lerp(2_400, 14_000, cell.intensity) * contribution,
        )
      })

      const index = row * width + column
      density[index] = THREE.MathUtils.clamp(localDensity, 0, 1)
      topHeightMeters[index] = localHeight
    }
  }

  return {
    key: `cells-${width}x${height}`,
    width,
    height,
    bounds,
    density,
    topHeightMeters,
  }
}

function focusSatelliteField(
  field: GOESCloudField,
  cells: StormCellVisualState[],
  projection: GeographicProjection,
): RenderCloudField {
  const density = new Array<number>(field.density.length).fill(0)

  for (let row = 0; row < field.height; row += 1) {
    const latitude = THREE.MathUtils.lerp(
      field.bounds.maxLatitude,
      field.bounds.minLatitude,
      row / Math.max(1, field.height - 1),
    )
    for (let column = 0; column < field.width; column += 1) {
      const index = row * field.width + column
      const sourceDensity = field.density[index]
      if (sourceDensity <= 0) continue

      const longitude = THREE.MathUtils.lerp(
        field.bounds.minLongitude,
        field.bounds.maxLongitude,
        column / Math.max(1, field.width - 1),
      )
      const [x, northing] = projectGeographicCoordinate([longitude, latitude], projection)
      const z = -northing
      let electricalInfluence = 0

      cells.forEach((cell) => {
        const focusRadius = Math.max(
          0.42,
          (cell.radiusKm + VISUAL_CONFIG.clouds.electricalFocusBufferKm)
            / 111.32
            * projection.scale,
        )
        const distance = Math.hypot(x - cell.position[0], z - cell.position[2])
        const influence = Math.exp(-0.5 * (distance / focusRadius) ** 2)
          * THREE.MathUtils.lerp(0.7, 1, THREE.MathUtils.clamp(cell.intensity, 0, 1))
        electricalInfluence = Math.max(electricalInfluence, influence)
      })

      const focus = cells.length > 0
        ? THREE.MathUtils.lerp(
          VISUAL_CONFIG.clouds.unfocusedOpacityScale,
          1,
          Math.pow(electricalInfluence, 0.72),
        )
        : VISUAL_CONFIG.clouds.unfocusedOpacityScale
      density[index] = sourceDensity * focus
    }
  }

  return {
    key: `goes-${field.width}x${field.height}`,
    width: field.width,
    height: field.height,
    bounds: field.bounds,
    density,
    topHeightMeters: field.topHeightMeters,
  }
}

function SatelliteCloudField({
  field,
  events,
  sceneTime,
  projection,
}: {
  field: RenderCloudField
  events: LightningEvent[]
  sceneTime: number | null
  projection: GeographicProjection
}) {
  const [resources] = useState(() => createCloudPlaneResources(field, projection))
  const materialRefs = useRef<Array<THREE.ShaderMaterial | null>>([])
  const currentDensity = useRef(new Float32Array(field.density))
  const targetDensity = useRef(new Float32Array(field.density))
  const currentHeight = useRef(new Float32Array(field.topHeightMeters.map((height) => (
    THREE.MathUtils.clamp((height - 300) / 15_700, 0, 1)
  ))))
  const targetHeight = useRef(new Float32Array(currentHeight.current))
  const colors = useMemo(() => ({
    slate: new THREE.Color(VISUAL_CONFIG.colors.cloudSlate),
    violet: new THREE.Color(VISUAL_CONFIG.colors.cloudViolet),
    flash: new THREE.Color(0.9, 0.94, 1),
  }), [])

  useEffect(() => () => {
    resources.geometry.dispose()
    resources.texture.dispose()
  }, [resources])

  useEffect(() => {
    targetDensity.current = new Float32Array(field.density)
    targetHeight.current = new Float32Array(field.topHeightMeters.map((height) => (
      THREE.MathUtils.clamp((height - 300) / 15_700, 0, 1)
    )))
  }, [field.density, field.topHeightMeters])

  useFrame((_, delta) => {
    const density = currentDensity.current
    const heights = currentHeight.current
    const densityTarget = targetDensity.current
    const heightTarget = targetHeight.current
    const blend = 1 - Math.exp(-VISUAL_CONFIG.clouds.dataTransitionSpeed * delta)

    for (let index = 0; index < density.length; index += 1) {
      density[index] += (densityTarget[index] - density[index]) * blend
      heights[index] += (heightTarget[index] - heights[index]) * blend
    }

    const now = sceneTime ?? performance.now()
    let flash = 0
    let flashPosition = new THREE.Vector3(0, 0, 0)
    events.forEach((event) => {
      const age = now - event.createdAt
      if (age < 0 || age > VISUAL_CONFIG.clouds.flashDurationMs) return
      const life = 1 - age / VISUAL_CONFIG.clouds.flashDurationMs
      const strength = Math.pow(life, 3) * getLightningIntensity(event)
      if (strength > flash) {
        flash = strength
        flashPosition = new THREE.Vector3(...event.position)
      }
    })

    for (let row = 0; row < field.height; row += 1) {
      for (let column = 0; column < field.width; column += 1) {
        const sourceIndex = row * field.width + column
        const textureRow = field.height - 1 - row
        const textureIndex = (textureRow * field.width + column) * 4
        resources.textureData[textureIndex] = Math.round(
          THREE.MathUtils.clamp(density[sourceIndex], 0, 1) * 255,
        )
        resources.textureData[textureIndex + 1] = Math.round(
          THREE.MathUtils.clamp(heights[sourceIndex], 0, 1) * 255,
        )
        resources.textureData[textureIndex + 2] = 0
        resources.textureData[textureIndex + 3] = 255
      }
    }
    resources.texture.needsUpdate = true

    materialRefs.current.forEach((material) => {
      if (!material) return
      material.uniforms.uFlash.value = flash * VISUAL_CONFIG.clouds.internalFlashIntensity
      material.uniforms.uFlashPosition.value.copy(flashPosition)
    })
  })

  return (
    <group renderOrder={4}>
      {CLOUD_LAYERS.map((layer, index) => (
        <mesh
          key={layer.heightFactor}
          geometry={resources.geometry}
          position={[0, VISUAL_CONFIG.clouds.layerHeight + index * VISUAL_CONFIG.clouds.verticalSpread, 0]}
          frustumCulled={false}
          renderOrder={4 + index}
        >
          <shaderMaterial
            ref={(material) => { materialRefs.current[index] = material }}
            vertexShader={cloudVertexShader}
            fragmentShader={cloudFragmentShader}
            uniforms={{
              uCloudMap: { value: resources.texture },
              uSlateColor: { value: colors.slate },
              uVioletColor: { value: colors.violet },
              uFlashColor: { value: colors.flash },
              uOpacity: {
                value: VISUAL_CONFIG.clouds.fieldOpacity * layer.opacityFactor,
              },
              uThreshold: { value: VISUAL_CONFIG.clouds.fieldThreshold },
              uThickness: { value: VISUAL_CONFIG.clouds.thickness },
              uVerticalScale: { value: VISUAL_CONFIG.clouds.verticalScale },
              uLayerFactor: { value: layer.heightFactor },
              uFlashPosition: { value: new THREE.Vector3() },
              uFlash: { value: 0 },
            }}
            transparent
            depthWrite={false}
            depthTest
            side={THREE.DoubleSide}
            blending={THREE.NormalBlending}
            toneMapped
          />
        </mesh>
      ))}
    </group>
  )
}

export function CloudLayer({
  cells,
  events,
  sceneTime,
  field,
  projection = FLORIDA_PROJECTION,
}: CloudLayerProps) {
  const derivedField = useMemo(() => deriveCellField(cells, projection), [cells, projection])
  const renderField = useMemo<RenderCloudField | null>(() => {
    if (!field) return derivedField
    return focusSatelliteField(field, cells, projection)
  }, [cells, derivedField, field, projection])

  if (!renderField) return null
  return (
    <SatelliteCloudField
      key={renderField.key}
      field={renderField}
      events={events}
      sceneTime={sceneTime}
      projection={projection}
    />
  )
}
