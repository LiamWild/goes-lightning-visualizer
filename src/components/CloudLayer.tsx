import { useEffect, useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import {
  createLightningWeatherSource,
  createWeatherIntensityField,
  disposeWeatherIntensityField,
  updateWeatherIntensityField,
  type CloudFieldDebugMode,
  type WeatherFieldSource,
  type WeatherIntensityField,
} from '../clouds/weatherIntensityField'
import { VISUAL_CONFIG, type CloudQuality } from '../config/visualConfig'
import type { GeographicProjection } from '../geography/types'
import type { LightningEvent } from '../types/lightning'
import { getLightningIntensity } from '../types/lightning'
import { padGeographicBounds } from '../utils/geographyGeometry'

interface CloudLayerProps {
  events: LightningEvent[]
  sceneTime: number | null
  quality: CloudQuality
  projection: GeographicProjection
  debugMode?: CloudFieldDebugMode
  supplementalSources?: WeatherFieldSource[]
}

interface CloudVolumeProps {
  field: WeatherIntensityField
  events: LightningEvent[]
  sceneTime: number | null
  quality: CloudQuality
}

const MAX_RAY_STEPS = 56
const MAX_INTERNAL_FLASHES = 4
const EMPTY_WEATHER_SOURCES: WeatherFieldSource[] = []

const volumeVertexShader = `
  varying vec3 vLocalPosition;
  void main() {
    vLocalPosition = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

const volumeFragmentShader = `
  #define MAX_RAY_STEPS ${MAX_RAY_STEPS}
  #define MAX_INTERNAL_FLASHES ${MAX_INTERNAL_FLASHES}

  uniform sampler2D uSmoothedField;
  uniform sampler2D uCloudMask;
  uniform vec3 uCameraLocal;
  uniform mat4 uModelMatrix;
  uniform vec3 uSlateColor;
  uniform vec3 uVioletColor;
  uniform vec3 uFlashColor;
  uniform vec3 uFlashPositions[MAX_INTERNAL_FLASHES];
  uniform float uFlashStrengths[MAX_INTERNAL_FLASHES];
  uniform float uTime;
  uniform float uDensity;
  uniform float uBrightness;
  uniform float uOpacity;
  uniform float uExtinction;
  uniform float uErosion;
  uniform float uDetailScale;
  uniform float uMaximumHeight;
  uniform float uLightningRadius;
  uniform float uLightningScattering;
  uniform int uRaySteps;
  varying vec3 vLocalPosition;

  float hash31(vec3 p) {
    p = fract(p * 0.1031);
    p += dot(p, p.yzx + 33.33);
    return fract((p.x + p.y) * p.z);
  }

  float valueNoise(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float n000 = hash31(i + vec3(0.0, 0.0, 0.0));
    float n100 = hash31(i + vec3(1.0, 0.0, 0.0));
    float n010 = hash31(i + vec3(0.0, 1.0, 0.0));
    float n110 = hash31(i + vec3(1.0, 1.0, 0.0));
    float n001 = hash31(i + vec3(0.0, 0.0, 1.0));
    float n101 = hash31(i + vec3(1.0, 0.0, 1.0));
    float n011 = hash31(i + vec3(0.0, 1.0, 1.0));
    float n111 = hash31(i + vec3(1.0, 1.0, 1.0));
    return mix(
      mix(mix(n000, n100, f.x), mix(n010, n110, f.x), f.y),
      mix(mix(n001, n101, f.x), mix(n011, n111, f.x), f.y),
      f.z
    );
  }

  float edgeNoise(vec3 p) {
    return valueNoise(p) * 0.62
      + valueNoise(p * 2.07 + 5.3) * 0.27
      + valueNoise(p * 4.13 - 8.1) * 0.11;
  }

  vec2 intersectBox(vec3 rayOrigin, vec3 rayDirection) {
    // Raymarch in the unit volume so geographic scene scale does not change step count.
    vec3 directionSign = mix(vec3(-1.0), vec3(1.0), step(vec3(0.0), rayDirection));
    vec3 safeDirection = directionSign * max(abs(rayDirection), vec3(0.00001));
    vec3 inverseDirection = 1.0 / safeDirection;
    vec3 first = (vec3(-0.5) - rayOrigin) * inverseDirection;
    vec3 second = (vec3(0.5) - rayOrigin) * inverseDirection;
    vec3 nearBounds = min(first, second);
    vec3 farBounds = max(first, second);
    return vec2(
      max(max(nearBounds.x, nearBounds.y), nearBounds.z),
      min(min(farBounds.x, farBounds.y), farBounds.z)
    );
  }

  float fieldDensity(vec3 localPosition) {
    vec2 uv = vec2(localPosition.x + 0.5, 0.5 - localPosition.z);
    float smoothed = texture2D(uSmoothedField, uv).r;
    float mask = texture2D(uCloudMask, uv).r;
    if (mask < 0.002) return 0.0;

    float boundaryFade = smoothstep(0.0, 0.025, uv.x)
      * (1.0 - smoothstep(0.975, 1.0, uv.x))
      * smoothstep(0.0, 0.025, uv.y)
      * (1.0 - smoothstep(0.975, 1.0, uv.y));

    float height = localPosition.y + 0.5;
    float topHeight = mix(0.18, uMaximumHeight, smoothstep(0.08, 0.78, smoothed));
    float baseFalloff = smoothstep(0.025, 0.105, height);
    float topFalloff = 1.0 - smoothstep(max(0.08, topHeight - 0.16), topHeight, height);

    vec3 noisePosition = vec3(
      uv.x * uDetailScale,
      height * 1.35,
      uv.y * uDetailScale
    );
    noisePosition += vec3(uTime * 0.006, 0.0, -uTime * 0.004);
    float noise = edgeNoise(noisePosition);
    float edgeBand = 1.0 - abs(mask * 2.0 - 1.0);
    float erodedMask = clamp(mask + (noise - 0.5) * uErosion * edgeBand, 0.0, 1.0);
    float internalVariation = 0.88 + (noise - 0.5) * 0.18;

    return clamp(
      erodedMask
        * boundaryFade
        * baseFalloff
        * topFalloff
        * mix(0.42, 1.0, smoothed)
        * internalVariation
        * uDensity,
      0.0,
      1.0
    );
  }

  void main() {
    vec3 rayDirection = normalize(vLocalPosition - uCameraLocal);
    vec2 hit = intersectBox(uCameraLocal, rayDirection);
    if (hit.x > hit.y) discard;

    float start = max(hit.x, 0.0);
    float end = hit.y;
    float travel = end - start;
    if (travel <= 0.0) discard;

    float stepSize = travel / float(uRaySteps);
    float jitter = hash31(vLocalPosition * 61.7);
    float t = start + jitter * stepSize;
    float alpha = 0.0;
    vec3 accumulated = vec3(0.0);

    for (int index = 0; index < MAX_RAY_STEPS; index += 1) {
      if (index >= uRaySteps || t > end || alpha > 0.985) break;
      vec3 samplePoint = uCameraLocal + rayDirection * t;
      float density = fieldDensity(samplePoint);
      if (density > 0.002) {
        vec3 worldPoint = (uModelMatrix * vec4(samplePoint, 1.0)).xyz;
        float localFlash = 0.0;
        for (int flashIndex = 0; flashIndex < MAX_INTERNAL_FLASHES; flashIndex += 1) {
          float flashDistance = distance(worldPoint, uFlashPositions[flashIndex]);
          localFlash += uFlashStrengths[flashIndex]
            * exp(-flashDistance * flashDistance / max(0.001, uLightningRadius * uLightningRadius));
        }
        float scatter = localFlash * uLightningScattering * (0.2 + density * 0.8);
        vec3 cloudColor = mix(uSlateColor, uVioletColor, 0.12 + density * 0.42);
        cloudColor *= (0.62 + density * 0.38) * uBrightness;
        cloudColor = mix(cloudColor, uFlashColor, clamp(scatter, 0.0, 0.94));
        float sampleAlpha = 1.0 - exp(-density * stepSize * uExtinction);
        accumulated += (1.0 - alpha) * cloudColor * sampleAlpha;
        alpha += (1.0 - alpha) * sampleAlpha;
      }
      t += stepSize;
    }

    if (alpha < 0.002) discard;
    float silhouetteFade = smoothstep(0.002, 0.026, alpha);
    gl_FragColor = vec4(accumulated, clamp(alpha * silhouetteFade * uOpacity, 0.0, 1.0));
  }
`

const debugVertexShader = `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

const debugFragmentShader = `
  uniform sampler2D uField;
  uniform vec3 uLowColor;
  uniform vec3 uHighColor;
  uniform float uOpacity;
  uniform float uGain;
  varying vec2 vUv;
  void main() {
    float value = clamp(texture2D(uField, vUv).r * uGain, 0.0, 1.0);
    if (value < 0.002) discard;
    vec3 color = mix(uLowColor, uHighColor, smoothstep(0.04, 0.8, value));
    gl_FragColor = vec4(color, value * uOpacity);
  }
`

function FieldPlane({
  field,
  texture,
  opacity,
  gain,
  height,
}: {
  field: WeatherIntensityField
  texture: THREE.Texture
  opacity: number
  gain: number
  height: number
}) {
  const center = field.sceneBounds.getCenter(new THREE.Vector2())
  const uniforms = useMemo(() => ({
    uField: { value: texture },
    uLowColor: { value: new THREE.Color(VISUAL_CONFIG.colors.activityDeepBlue) },
    uHighColor: { value: new THREE.Color(VISUAL_CONFIG.colors.activityCyan) },
    uOpacity: { value: opacity },
    uGain: { value: gain },
  }), [gain, opacity, texture])
  return (
    <mesh
      position={[center.x, height, center.y]}
      rotation={[-Math.PI / 2, 0, 0]}
      scale={[field.sceneSize.x, field.sceneSize.y, 1]}
      renderOrder={5}
    >
      <planeGeometry args={[1, 1]} />
      <shaderMaterial
        vertexShader={debugVertexShader}
        fragmentShader={debugFragmentShader}
        uniforms={uniforms}
        transparent
        depthWrite={false}
        side={THREE.DoubleSide}
        toneMapped={false}
      />
    </mesh>
  )
}

function CloudVolume({ field, events, sceneTime, quality }: CloudVolumeProps) {
  const mesh = useRef<THREE.Mesh>(null)
  const material = useRef<THREE.ShaderMaterial>(null)
  const camera = useThree((state) => state.camera)
  const center = field.sceneBounds.getCenter(new THREE.Vector2())
  const maximumWorldHeight = VISUAL_CONFIG.clouds.field.maximumWorldHeight
  const flashPositions = useMemo(
    () => Array.from({ length: MAX_INTERNAL_FLASHES }, () => new THREE.Vector3(99, 99, 99)),
    [],
  )
  const flashStrengths = useMemo(() => new Float32Array(MAX_INTERNAL_FLASHES), [])
  const uniforms = useMemo(() => ({
    uSmoothedField: { value: field.smoothedTexture },
    uCloudMask: { value: field.maskTexture },
    uCameraLocal: { value: new THREE.Vector3() },
    uModelMatrix: { value: new THREE.Matrix4() },
    uSlateColor: { value: new THREE.Color(VISUAL_CONFIG.colors.cloudSlate) },
    uVioletColor: { value: new THREE.Color(VISUAL_CONFIG.colors.cloudViolet) },
    uFlashColor: { value: new THREE.Color(0.9, 0.94, 1) },
    uFlashPositions: { value: flashPositions },
    uFlashStrengths: { value: flashStrengths },
    uTime: { value: 0 },
    uDensity: { value: VISUAL_CONFIG.clouds.raymarch.density },
    uBrightness: { value: VISUAL_CONFIG.clouds.raymarch.brightness },
    uOpacity: { value: VISUAL_CONFIG.clouds.raymarch.opacity },
    uExtinction: { value: VISUAL_CONFIG.clouds.raymarch.extinction },
    uErosion: { value: VISUAL_CONFIG.clouds.field.edgeErosion },
    uDetailScale: { value: VISUAL_CONFIG.clouds.raymarch.detailScale },
    uMaximumHeight: { value: VISUAL_CONFIG.clouds.field.maximumHeightFraction },
    uLightningRadius: { value: VISUAL_CONFIG.clouds.raymarch.lightningIlluminationRadius },
    uLightningScattering: { value: VISUAL_CONFIG.clouds.raymarch.lightningScatteringStrength },
    uRaySteps: { value: VISUAL_CONFIG.clouds.quality[quality].raySteps },
  }), [field, flashPositions, flashStrengths, quality])

  useFrame((state) => {
    const currentMesh = mesh.current
    const currentMaterial = material.current
    if (!currentMesh || !currentMaterial) return
    currentMaterial.uniforms.uTime.value = state.clock.getElapsedTime()
    currentMesh.worldToLocal(currentMaterial.uniforms.uCameraLocal.value.copy(camera.position))
    currentMaterial.uniforms.uModelMatrix.value.copy(currentMesh.matrixWorld)

    const now = sceneTime ?? performance.now()
    flashStrengths.fill(0)
    let flashIndex = 0
    for (let index = events.length - 1; index >= 0 && flashIndex < MAX_INTERNAL_FLASHES; index -= 1) {
      const event = events[index]
      const age = now - event.createdAt
      if (age < 0 || age > VISUAL_CONFIG.clouds.flashDurationMs) continue
      const [x, y, z] = event.position
      const intensity = getLightningIntensity(event)
      if (![x, y, z, intensity].every(Number.isFinite)) continue
      const lifetime = 1 - age / VISUAL_CONFIG.clouds.flashDurationMs
      flashPositions[flashIndex].set(x, y, z)
      flashStrengths[flashIndex] = lifetime * lifetime
        * intensity
        * VISUAL_CONFIG.clouds.internalFlashIntensity
      flashIndex += 1
    }
  })

  return (
    <mesh
      ref={mesh}
      position={[
        center.x,
        VISUAL_CONFIG.clouds.field.baseHeight + maximumWorldHeight * 0.5,
        center.y,
      ]}
      scale={[field.sceneSize.x, maximumWorldHeight, field.sceneSize.y]}
      frustumCulled
      renderOrder={4}
    >
      <boxGeometry args={[1, 1, 1]} />
      <shaderMaterial
        key="weather-field-cloud-volume-v1"
        ref={material}
        vertexShader={volumeVertexShader}
        fragmentShader={volumeFragmentShader}
        uniforms={uniforms}
        transparent
        depthWrite={false}
        depthTest
        side={THREE.BackSide}
        blending={THREE.NormalBlending}
        toneMapped
      />
    </mesh>
  )
}

function debugTexture(field: WeatherIntensityField, mode: CloudFieldDebugMode) {
  if (mode === 'raw') return field.rawTexture
  if (mode === 'smoothed') return field.smoothedTexture
  return field.maskTexture
}

function debugGain(mode: CloudFieldDebugMode) {
  if (mode === 'raw') return 1.8
  if (mode === 'smoothed') return 8
  return 1
}

export function CloudLayer({
  events,
  sceneTime,
  quality,
  projection,
  debugMode = 'off',
  supplementalSources = EMPTY_WEATHER_SOURCES,
}: CloudLayerProps) {
  const gl = useThree((state) => state.gl)
  const paddedBounds = useMemo(() => padGeographicBounds(
    projection.bounds,
    VISUAL_CONFIG.clouds.field.paddingFraction,
  ), [projection])
  const field = useMemo(() => createWeatherIntensityField(
    paddedBounds,
    projection,
    VISUAL_CONFIG.clouds.field.resolution,
  ), [paddedBounds, projection])
  const lightningSource = useMemo(() => createLightningWeatherSource(
    events,
    VISUAL_CONFIG.clouds.field.retentionMs,
    VISUAL_CONFIG.clouds.field.decaySeconds,
  ), [events])
  const sources = useMemo<WeatherFieldSource[]>(
    () => [lightningSource, ...supplementalSources],
    [lightningSource, supplementalSources],
  )
  const lastUpdateAt = useRef(Number.NEGATIVE_INFINITY)

  useEffect(() => {
    lastUpdateAt.current = Number.NEGATIVE_INFINITY
    return () => disposeWeatherIntensityField(field)
  }, [field])

  useFrame(() => {
    const wallTime = performance.now()
    if (wallTime - lastUpdateAt.current < VISUAL_CONFIG.clouds.field.updateIntervalMs) return
    updateWeatherIntensityField(
      field,
      sources,
      sceneTime ?? wallTime,
      VISUAL_CONFIG.clouds.field,
    )
    lastUpdateAt.current = wallTime
  })

  if (!gl.capabilities.isWebGL2) {
    return (
      <FieldPlane
        field={field}
        texture={field.maskTexture}
        opacity={VISUAL_CONFIG.clouds.field.fallbackOpacity}
        gain={1}
        height={VISUAL_CONFIG.clouds.field.baseHeight + 0.045}
      />
    )
  }

  const effectiveDebugMode = import.meta.env.DEV ? debugMode : 'off'

  return (
    <>
      <CloudVolume field={field} events={events} sceneTime={sceneTime} quality={quality} />
      {effectiveDebugMode !== 'off' && (
        <FieldPlane
          field={field}
          texture={debugTexture(field, effectiveDebugMode)}
          opacity={0.78}
          gain={debugGain(effectiveDebugMode)}
          height={VISUAL_CONFIG.clouds.field.baseHeight + 0.025}
        />
      )}
    </>
  )
}
