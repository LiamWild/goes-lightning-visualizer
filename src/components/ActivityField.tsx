import { useEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { VISUAL_CONFIG } from '../config/visualConfig'
import {
  getLightningIntensity,
  type LightningEvent,
  type StormCellVisualState,
} from '../types/lightning'

interface ActivityFieldProps {
  shapes?: THREE.Shape[]
  geometry?: THREE.BufferGeometry
  events: LightningEvent[]
  clusters: StormCellVisualState[]
  sceneTime: number | null
  projectionScale?: number
  surfaceOffset?: number
}

interface FieldResources {
  bounds: THREE.Box2
  size: THREE.Vector2
  raw: Float32Array
  smoothed: Float32Array
  pixels: Uint8Array
  texture: THREE.DataTexture
}

const activityVertexShader = `
  varying vec2 vLocalPosition;

  void main() {
    vLocalPosition = position.xy;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

const activityFragmentShader = `
  uniform sampler2D uActivityField;
  uniform vec2 uFieldMinimum;
  uniform vec2 uFieldSize;
  uniform vec3 uActivityDeepBlue;
  uniform vec3 uActivityIndigo;
  uniform vec3 uActivityViolet;
  uniform vec3 uActivityCyan;
  uniform vec3 uColorThresholds;
  varying vec2 vLocalPosition;

  void main() {
    vec2 fieldUv = clamp((vLocalPosition - uFieldMinimum) / uFieldSize, 0.0, 1.0);
    float intensity = texture2D(uActivityField, fieldUv).r;

    if (intensity < 0.002) discard;

    float grainA = sin(vLocalPosition.x * 23.0 + sin(vLocalPosition.y * 6.5));
    float grainB = sin(vLocalPosition.y * 29.0 - vLocalPosition.x * 3.5);
    float materialGrain = 0.92 + 0.08 * smoothstep(-0.35, 0.7, grainA * grainB);
    float shapedIntensity = clamp(intensity * materialGrain, 0.0, 1.0);

    float moderateMix = smoothstep(uColorThresholds.x, uColorThresholds.y, shapedIntensity);
    float highMix = smoothstep(uColorThresholds.y, uColorThresholds.z, shapedIntensity);
    vec3 moderateColor = mix(uActivityIndigo, uActivityViolet, 0.58);
    vec3 highColor = mix(uActivityViolet, uActivityCyan, 0.62);
    vec3 color = mix(uActivityDeepBlue, moderateColor, moderateMix);
    color = mix(color, highColor, highMix);

    float visibility = smoothstep(0.0, uColorThresholds.x, shapedIntensity);
    float presence = visibility * mix(0.025, 0.17, highMix) * materialGrain;
    gl_FragColor = vec4(color, presence);
  }
`

function createFieldResources(
  shapes: THREE.Shape[] | undefined,
  geometry: THREE.BufferGeometry | undefined,
): FieldResources {
  const resolution = VISUAL_CONFIG.activity.fieldResolution
  const bounds = new THREE.Box2()

  shapes?.forEach((shape) => {
    shape.getPoints().forEach((point) => bounds.expandByPoint(point))
  })

  const positions = geometry?.getAttribute('position')
  if (positions) {
    for (let index = 0; index < positions.count; index += 1) {
      bounds.expandByPoint(new THREE.Vector2(positions.getX(index), positions.getY(index)))
    }
  }

  if (bounds.isEmpty()) {
    bounds.set(new THREE.Vector2(-1, -1), new THREE.Vector2(1, 1))
  }

  const size = bounds.getSize(new THREE.Vector2())
  const raw = new Float32Array(resolution * resolution)
  const smoothed = new Float32Array(resolution * resolution)
  const pixels = new Uint8Array(resolution * resolution)
  const texture = new THREE.DataTexture(
    pixels,
    resolution,
    resolution,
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

  return { bounds, size, raw, smoothed, pixels, texture }
}

function addRadialInfluence(
  field: FieldResources,
  localX: number,
  localY: number,
  radius: number,
  strength: number,
) {
  const resolution = VISUAL_CONFIG.activity.fieldResolution
  const centerX = ((localX - field.bounds.min.x) / field.size.x) * (resolution - 1)
  const centerY = ((localY - field.bounds.min.y) / field.size.y) * (resolution - 1)
  const radiusX = (radius / field.size.x) * (resolution - 1)
  const radiusY = (radius / field.size.y) * (resolution - 1)
  const falloffExtent = 2.6
  const minX = Math.max(0, Math.floor(centerX - radiusX * falloffExtent))
  const maxX = Math.min(resolution - 1, Math.ceil(centerX + radiusX * falloffExtent))
  const minY = Math.max(0, Math.floor(centerY - radiusY * falloffExtent))
  const maxY = Math.min(resolution - 1, Math.ceil(centerY + radiusY * falloffExtent))
  const radiusSquared = radius * radius

  for (let y = minY; y <= maxY; y += 1) {
    const sceneY = field.bounds.min.y + (y / (resolution - 1)) * field.size.y

    for (let x = minX; x <= maxX; x += 1) {
      const sceneX = field.bounds.min.x + (x / (resolution - 1)) * field.size.x
      const distanceSquared = (sceneX - localX) ** 2 + (sceneY - localY) ** 2
      const falloff = Math.exp(-distanceSquared / (2 * radiusSquared))
      field.raw[y * resolution + x] += strength * falloff
    }
  }
}

function addEventInfluence(
  field: FieldResources,
  event: LightningEvent,
  temporalStrength: number,
) {
  addRadialInfluence(
    field,
    event.position[0],
    -event.position[2],
    VISUAL_CONFIG.activity.influenceRadius,
    temporalStrength,
  )
}

function addClusterInfluence(
  field: FieldResources,
  cluster: StormCellVisualState,
  projectionScale: number,
) {
  const sceneRadius = cluster.radiusKm / 111.32 * projectionScale
  const radius = Math.max(VISUAL_CONFIG.activity.influenceRadius * 1.65, sceneRadius * 0.72)
  addRadialInfluence(
    field,
    cluster.position[0],
    -cluster.position[2],
    radius,
    cluster.intensity * VISUAL_CONFIG.activity.clusterContribution,
  )
}

function smoothAndUploadField(field: FieldResources) {
  const resolution = VISUAL_CONFIG.activity.fieldResolution
  const smoothing = VISUAL_CONFIG.activity.smoothingStrength
  const maximumIntensity = VISUAL_CONFIG.activity.maximumIntensity

  for (let y = 0; y < resolution; y += 1) {
    const previousY = Math.max(0, y - 1)
    const nextY = Math.min(resolution - 1, y + 1)

    for (let x = 0; x < resolution; x += 1) {
      const previousX = Math.max(0, x - 1)
      const nextX = Math.min(resolution - 1, x + 1)
      const index = y * resolution + x
      const center = field.raw[index]
      const cross = field.raw[y * resolution + previousX]
        + field.raw[y * resolution + nextX]
        + field.raw[previousY * resolution + x]
        + field.raw[nextY * resolution + x]
      const diagonals = field.raw[previousY * resolution + previousX]
        + field.raw[previousY * resolution + nextX]
        + field.raw[nextY * resolution + previousX]
        + field.raw[nextY * resolution + nextX]
      const blurred = (center * 4 + cross * 2 + diagonals) / 16
      const value = THREE.MathUtils.lerp(center, blurred, smoothing)

      field.smoothed[index] = value
      field.pixels[index] = Math.round(Math.min(value / maximumIntensity, 1) * 255)
    }
  }

  field.texture.needsUpdate = true
}

function updateField(
  field: FieldResources,
  events: LightningEvent[],
  clusters: StormCellVisualState[],
  now: number,
  projectionScale: number,
) {
  field.raw.fill(0)

  clusters.forEach((cluster) => addClusterInfluence(field, cluster, projectionScale))

  events.forEach((event) => {
    const ageMs = now - event.createdAt
    if (ageMs < 0 || ageMs >= VISUAL_CONFIG.strike.activityRetentionMs) return

    const ageSeconds = ageMs / 1000
    const temporalStrength = getLightningIntensity(event)
      * Math.exp(-VISUAL_CONFIG.activity.decaySpeed * ageSeconds)

    addEventInfluence(field, event, temporalStrength)
  })

  smoothAndUploadField(field)
}

export function ActivityField({
  shapes,
  geometry,
  events,
  clusters,
  sceneTime,
  projectionScale = VISUAL_CONFIG.projection.scale,
  surfaceOffset = VISUAL_CONFIG.florida.surfaceZ + 0.003,
}: ActivityFieldProps) {
  const material = useRef<THREE.ShaderMaterial>(null)
  const lastUpdateAt = useRef(0)
  const lastSampleTime = useRef(Number.NaN)
  const lastEventCount = useRef(-1)
  const lastClusterSignature = useRef('')
  const field = useMemo(() => createFieldResources(shapes, geometry), [geometry, shapes])
  const uniforms = useMemo(() => ({
    uActivityField: { value: field.texture },
    uFieldMinimum: { value: field.bounds.min },
    uFieldSize: { value: field.size },
    uActivityDeepBlue: { value: new THREE.Color(VISUAL_CONFIG.colors.activityDeepBlue) },
    uActivityIndigo: { value: new THREE.Color(VISUAL_CONFIG.colors.activityIndigo) },
    uActivityViolet: { value: new THREE.Color(VISUAL_CONFIG.colors.activityViolet) },
    uActivityCyan: { value: new THREE.Color(VISUAL_CONFIG.colors.activityCyan) },
    uColorThresholds: {
      value: new THREE.Vector3(
        VISUAL_CONFIG.activity.colorThresholds.low,
        VISUAL_CONFIG.activity.colorThresholds.moderate,
        VISUAL_CONFIG.activity.colorThresholds.high,
      ),
    },
  }), [field])

  useEffect(() => () => field.texture.dispose(), [field])

  useFrame(() => {
    if (!material.current) return

    const wallTime = performance.now()
    const sampleTime = sceneTime ?? wallTime
    const eventCountChanged = events.length !== lastEventCount.current
    const clusterSignature = clusters.map((cluster) => (
      `${cluster.id}:${cluster.position[0].toFixed(2)}:${cluster.position[2].toFixed(2)}:${cluster.intensity.toFixed(2)}`
    )).join('|')
    const clustersChanged = clusterSignature !== lastClusterSignature.current
    const sampleTimeChanged = sampleTime !== lastSampleTime.current

    if (!eventCountChanged && !clustersChanged && !sampleTimeChanged) return

    if (
      !eventCountChanged
      && !clustersChanged
      && wallTime - lastUpdateAt.current < VISUAL_CONFIG.activity.updateIntervalMs
    ) {
      return
    }

    updateField(field, events, clusters, sampleTime, projectionScale)
    lastUpdateAt.current = wallTime
    lastSampleTime.current = sampleTime
    lastEventCount.current = events.length
    lastClusterSignature.current = clusterSignature
  })

  return (
    <mesh
      geometry={geometry}
      position={[0, 0, surfaceOffset]}
      renderOrder={1}
    >
      {!geometry && shapes && <shapeGeometry args={[shapes]} />}
      <shaderMaterial
        ref={material}
        vertexShader={activityVertexShader}
        fragmentShader={activityFragmentShader}
        uniforms={uniforms}
        transparent
        depthWrite={false}
        side={THREE.DoubleSide}
      />
    </mesh>
  )
}
