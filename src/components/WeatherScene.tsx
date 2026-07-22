import { useCallback, useEffect, useMemo, useRef, type ComponentRef } from 'react'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { OrbitControls } from '@react-three/drei'
import { Bloom, EffectComposer } from '@react-three/postprocessing'
import * as THREE from 'three'
import type { CloudFieldDebugMode } from '../clouds/weatherIntensityField'
import type { CountyActivity } from '../counties/countyAggregation'
import { VISUAL_CONFIG, type CloudQuality } from '../config/visualConfig'
import { sampleElevationMeters } from '../geography/elevationGrid'
import { USA_GEOGRAPHY_CONFIG } from '../geography/geographyConfig'
import { createContiguousUSProjection } from '../geography/nationalProjection'
import type {
  NationalStateActivity,
  NationalStateSelection,
} from '../geography/nationalTypes'
import type {
  ElevationGrid,
  GeographicCameraPreset,
  ResolvedGeographyConfig,
} from '../geography/types'
import type {
  CountyFeatureCollection,
  GeoBoundaryFeatureCollection,
  StateFeatureCollection,
} from '../types/geo'
import type { LightningEvent, Point3, StormCellVisualState } from '../types/lightning'
import { CloudLayer } from './CloudLayer'
import type { CountySelection } from './CountyLayer'
import { LightningEffect } from './LightningEffect'
import { NationalOverview } from './national'
import { StateDetailSurface } from './StateDetailSurface'

export interface StateSceneDefinition {
  boundary: GeoBoundaryFeatureCollection
  counties: CountyFeatureCollection | null
  elevationGrid: ElevationGrid
  config: ResolvedGeographyConfig
}

interface WeatherSceneProps {
  nationalStates: StateFeatureCollection | null
  nationalElevationGrid: ElevationGrid | null
  nationalEvents: LightningEvent[]
  nationalStateActivity?: ReadonlyMap<string, NationalStateActivity>
  selectedState: StateSceneDefinition | null
  stateEvents: LightningEvent[]
  stateCloudEvents: LightningEvent[]
  countyActivity: CountyActivity[]
  countySelection: CountySelection | null
  stormCells: StormCellVisualState[]
  cloudDebugMode: CloudFieldDebugMode
  sceneTime: number | null
  sampleEpochTime: number
  cloudsEnabled: boolean
  cloudQuality: CloudQuality
  resetViewRequest: number
  onStateHover: (selection: NationalStateSelection | null) => void
  onStateSelect: (selection: NationalStateSelection) => void
  onStrike: (position: Point3) => void
}

interface ResetState {
  startedAt: number
  position: THREE.Vector3
  target: THREE.Vector3
  zoom: number
  fov: number
}

function CameraRig({
  preset,
  viewKey,
  resetViewRequest,
}: {
  preset: GeographicCameraPreset
  viewKey: string
  resetViewRequest: number
}) {
  const camera = useThree((state) => state.camera) as THREE.PerspectiveCamera
  const controls = useRef<ComponentRef<typeof OrbitControls>>(null)
  const resetState = useRef<ResetState | null>(null)
  const previousResetRequest = useRef(resetViewRequest)
  const previousViewKey = useRef<string | null>(null)
  const scratchTarget = useRef(new THREE.Vector3())

  const startTransition = useCallback(() => {
    if (!controls.current) return
    resetState.current = {
      startedAt: performance.now(),
      position: camera.position.clone(),
      target: controls.current.target.clone(),
      zoom: camera.zoom,
      fov: camera.fov,
    }
  }, [camera])

  useEffect(() => {
    if (previousViewKey.current === null) {
      previousViewKey.current = viewKey
      camera.position.set(...preset.position)
      camera.zoom = preset.defaultZoom
      camera.fov = preset.fov
      camera.up.set(0, 1, 0)
      camera.lookAt(...preset.target)
      camera.updateProjectionMatrix()
      controls.current?.target.set(...preset.target)
      controls.current?.update()
      return
    }

    if (previousViewKey.current !== viewKey) {
      previousViewKey.current = viewKey
      startTransition()
    }
  }, [camera, preset, startTransition, viewKey])

  useEffect(() => {
    if (previousResetRequest.current === resetViewRequest) return
    previousResetRequest.current = resetViewRequest
    startTransition()
  }, [resetViewRequest, startTransition])

  useFrame(() => {
    const orbit = controls.current
    if (!orbit) return

    const reset = resetState.current
    if (reset) {
      const progress = Math.min(
        1,
        (performance.now() - reset.startedAt) / VISUAL_CONFIG.camera.resetDurationMs,
      )
      const eased = 1 - (1 - progress) ** 3
      camera.position.lerpVectors(
        reset.position,
        scratchTarget.current.set(...preset.position),
        eased,
      )
      orbit.target.lerpVectors(
        reset.target,
        scratchTarget.current.set(...preset.target),
        eased,
      )
      camera.zoom = THREE.MathUtils.lerp(reset.zoom, preset.defaultZoom, eased)
      camera.fov = THREE.MathUtils.lerp(reset.fov, preset.fov, eased)
      camera.updateProjectionMatrix()
      if (progress >= 1) resetState.current = null
    }

    const bounds = preset.panBounds
    const previousX = orbit.target.x
    const previousY = orbit.target.y
    const previousZ = orbit.target.z
    orbit.target.set(
      THREE.MathUtils.clamp(previousX, -bounds.x, bounds.x),
      THREE.MathUtils.clamp(previousY, bounds.yMinimum, bounds.yMaximum),
      THREE.MathUtils.clamp(previousZ, -bounds.z, bounds.z),
    )
    camera.position.add(scratchTarget.current.set(
      orbit.target.x - previousX,
      orbit.target.y - previousY,
      orbit.target.z - previousZ,
    ))
    orbit.update()
  })

  return (
    <OrbitControls
      ref={controls}
      makeDefault
      enableDamping
      dampingFactor={VISUAL_CONFIG.camera.dampingFactor}
      enablePan
      enableRotate
      enableZoom
      autoRotate={false}
      minDistance={preset.minimumDistance}
      maxDistance={preset.maximumDistance}
      minPolarAngle={VISUAL_CONFIG.camera.minimumPolarAngle}
      maxPolarAngle={VISUAL_CONFIG.camera.maximumPolarAngle}
      rotateSpeed={VISUAL_CONFIG.camera.rotateSpeed}
      panSpeed={VISUAL_CONFIG.camera.panSpeed}
      zoomSpeed={VISUAL_CONFIG.camera.zoomSpeed}
      screenSpacePanning={false}
      mouseButtons={{
        LEFT: THREE.MOUSE.ROTATE,
        MIDDLE: THREE.MOUSE.PAN,
        RIGHT: THREE.MOUSE.PAN,
      }}
      touches={{
        ONE: THREE.TOUCH.ROTATE,
        TWO: THREE.TOUCH.DOLLY_PAN,
      }}
      onStart={() => { resetState.current = null }}
    />
  )
}

function SceneContents(props: WeatherSceneProps) {
  const {
    nationalStates,
    nationalElevationGrid,
    nationalEvents,
    nationalStateActivity,
    selectedState,
    stateEvents,
    stateCloudEvents,
    countyActivity,
    countySelection,
    stormCells,
    cloudDebugMode,
    sceneTime,
    sampleEpochTime,
    cloudsEnabled,
    cloudQuality,
    resetViewRequest,
    onStateHover,
    onStateSelect,
    onStrike,
  } = props
  const isNational = selectedState === null
  const cameraPreset = isNational
    ? USA_GEOGRAPHY_CONFIG.defaultCamera
    : selectedState.config.defaultCamera
  const nationalProjection = useMemo(() => createContiguousUSProjection(), [])
  const nationalElevationSampler = useMemo(() => (
    nationalElevationGrid
      ? (longitude: number, latitude: number) => sampleElevationMeters(
          nationalElevationGrid,
          [longitude, latitude],
        )
      : () => 0
  ), [nationalElevationGrid])
  const sampleTime = sceneTime ?? performance.now()
  const visibleEvents = stateEvents.filter((event) => {
    const age = sampleTime - event.createdAt
    return age >= 0 && age < VISUAL_CONFIG.strike.durationMs
  })

  return (
    <>
      <CameraRig
        preset={cameraPreset}
        viewKey={isNational ? 'USA' : selectedState.config.id}
        resetViewRequest={resetViewRequest}
      />
      <fog
        attach="fog"
        args={[
          VISUAL_CONFIG.colors.fog,
          isNational ? 15 : VISUAL_CONFIG.fog.near,
          isNational ? 34 : VISUAL_CONFIG.fog.far,
        ]}
      />

      <ambientLight color={VISUAL_CONFIG.colors.ambientLight} intensity={isNational ? 0.16 : 0.12} />
      <hemisphereLight
        color={VISUAL_CONFIG.colors.hemisphereSky}
        groundColor={VISUAL_CONFIG.colors.hemisphereGround}
        intensity={isNational ? 0.28 : 0.22}
      />
      <directionalLight
        color={VISUAL_CONFIG.colors.directionalLight}
        intensity={isNational ? 1.2 : 1.45}
        position={[-5.5, 8.5, 4]}
      />

      {isNational && nationalStates && nationalElevationGrid && (
        <NationalOverview
          states={nationalStates}
          events={nationalEvents}
          stateActivity={nationalStateActivity}
          projection={nationalProjection}
          elevationSampler={nationalElevationSampler}
          sampleTimeMs={sampleEpochTime}
          config={{
            terrainVerticalScale: USA_GEOGRAPHY_CONFIG.terrainAsset.verticalExaggeration,
            maximumTerrainTriangleEdge: 0.56,
            maximumVisibleFlashes: 64,
            maximumCloudCells: 8,
            cloudsEnabled,
          }}
          onStateHover={onStateHover}
          onStateSelect={onStateSelect}
        />
      )}

      {selectedState && (
        <>
          <StateDetailSurface
            boundary={selectedState.boundary}
            config={selectedState.config}
            elevationGrid={selectedState.elevationGrid}
            counties={selectedState.counties}
            countyActivity={countyActivity}
            countySelection={countySelection}
            events={stateEvents}
            stormCells={stormCells}
            sceneTime={sceneTime}
            onStrike={onStrike}
          />
          {cloudsEnabled && (
            <CloudLayer
              events={stateCloudEvents}
              sceneTime={sceneTime}
              quality={cloudQuality}
              projection={selectedState.config.projection}
              debugMode={cloudDebugMode}
            />
          )}
          {visibleEvents.map((event) => (
            <LightningEffect key={event.id} event={event} sceneTime={sceneTime} />
          ))}
        </>
      )}

      <EffectComposer multisampling={0}>
        <Bloom
          intensity={VISUAL_CONFIG.scene.bloomIntensity}
          luminanceThreshold={VISUAL_CONFIG.scene.bloomThreshold}
          luminanceSmoothing={0.24}
          mipmapBlur
        />
      </EffectComposer>
    </>
  )
}

export function WeatherScene(props: WeatherSceneProps) {
  const camera = props.selectedState?.config.defaultCamera
    ?? USA_GEOGRAPHY_CONFIG.defaultCamera

  return (
    <Canvas
      className="scene-canvas"
      camera={{
        position: camera.position,
        fov: camera.fov,
        near: 0.1,
        far: 60,
      }}
      dpr={[1, 1.65]}
      gl={{ antialias: true, alpha: false, powerPreference: 'high-performance' }}
      onCreated={({ gl }) => {
        gl.setClearColor(
          new THREE.Color(VISUAL_CONFIG.colors.background)
            .multiplyScalar(VISUAL_CONFIG.scene.backgroundBrightness),
        )
        gl.toneMapping = THREE.ACESFilmicToneMapping
        gl.toneMappingExposure = 0.78
      }}
    >
      <SceneContents {...props} />
    </Canvas>
  )
}
