import { useEffect, useRef, type ComponentRef } from 'react'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { OrbitControls } from '@react-three/drei'
import { Bloom, EffectComposer } from '@react-three/postprocessing'
import * as THREE from 'three'
import type { CountyActivity } from '../counties/countyAggregation'
import { VISUAL_CONFIG } from '../config/visualConfig'
import type { GOESCloudField } from '../live/useGOESCloudField'
import type { CountyFeatureCollection, FloridaFeatureCollection } from '../types/geo'
import type { LightningEvent, Point3, StormCellVisualState } from '../types/lightning'
import { CloudLayer } from './CloudLayer'
import type { CountySelection } from './CountyLayer'
import { FloridaSurface } from './FloridaSurface'
import { LightningEffect } from './LightningEffect'

interface WeatherSceneProps {
  boundary: FloridaFeatureCollection | null
  counties: CountyFeatureCollection | null
  countyActivity: CountyActivity[]
  countySelection: CountySelection | null
  events: LightningEvent[]
  stormCells: StormCellVisualState[]
  cloudField: GOESCloudField | null
  sceneTime: number | null
  cloudsEnabled: boolean
  resetViewRequest: number
  onStrike: (position: Point3) => void
}

interface ResetState {
  startedAt: number
  position: THREE.Vector3
  target: THREE.Vector3
  zoom: number
}

function CameraRig({ resetViewRequest }: { resetViewRequest: number }) {
  const camera = useThree((state) => state.camera)
  const controls = useRef<ComponentRef<typeof OrbitControls>>(null)
  const resetState = useRef<ResetState | null>(null)
  const previousResetRequest = useRef(resetViewRequest)
  const scratchTarget = useRef(new THREE.Vector3())

  useEffect(() => {
    camera.position.set(...VISUAL_CONFIG.camera.position)
    camera.zoom = VISUAL_CONFIG.camera.defaultZoom
    camera.up.set(0, 1, 0)
    camera.lookAt(...VISUAL_CONFIG.camera.target)
    camera.updateProjectionMatrix()
    controls.current?.target.set(...VISUAL_CONFIG.camera.target)
    controls.current?.update()
  }, [camera])

  useEffect(() => {
    if (previousResetRequest.current === resetViewRequest || !controls.current) return
    previousResetRequest.current = resetViewRequest
    resetState.current = {
      startedAt: performance.now(),
      position: camera.position.clone(),
      target: controls.current.target.clone(),
      zoom: camera.zoom,
    }
  }, [camera, resetViewRequest])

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
        scratchTarget.current.set(...VISUAL_CONFIG.camera.position),
        eased,
      )
      orbit.target.lerpVectors(
        reset.target,
        scratchTarget.current.set(...VISUAL_CONFIG.camera.target),
        eased,
      )
      camera.zoom = THREE.MathUtils.lerp(reset.zoom, VISUAL_CONFIG.camera.defaultZoom, eased)
      camera.updateProjectionMatrix()
      if (progress >= 1) resetState.current = null
    }

    const bounds = VISUAL_CONFIG.camera.panBounds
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
      minDistance={VISUAL_CONFIG.camera.minimumDistance}
      maxDistance={VISUAL_CONFIG.camera.maximumDistance}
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

function SceneContents({
  boundary,
  counties,
  countyActivity,
  countySelection,
  events,
  stormCells,
  cloudField,
  sceneTime,
  cloudsEnabled,
  resetViewRequest,
  onStrike,
}: WeatherSceneProps) {
  const sampleTime = sceneTime ?? performance.now()
  const visibleEvents = events.filter((event) => {
    const age = sampleTime - event.createdAt
    return age >= 0 && age < VISUAL_CONFIG.strike.durationMs
  })

  return (
    <>
      <CameraRig resetViewRequest={resetViewRequest} />
      <fog attach="fog" args={[VISUAL_CONFIG.colors.fog, VISUAL_CONFIG.fog.near, VISUAL_CONFIG.fog.far]} />

      <ambientLight color={VISUAL_CONFIG.colors.ambientLight} intensity={0.12} />
      <hemisphereLight
        color={VISUAL_CONFIG.colors.hemisphereSky}
        groundColor={VISUAL_CONFIG.colors.hemisphereGround}
        intensity={0.22}
      />
      <directionalLight
        castShadow
        color={VISUAL_CONFIG.colors.directionalLight}
        intensity={1.45}
        position={[-5.5, 8.5, 4]}
      />

      {boundary && (
        <FloridaSurface
          boundary={boundary}
          counties={counties}
          countyActivity={countyActivity}
          countySelection={countySelection}
          events={events}
          stormCells={stormCells}
          sceneTime={sceneTime}
          onStrike={onStrike}
        />
      )}
      {cloudsEnabled && (
        <CloudLayer
          cells={stormCells}
          events={events}
          sceneTime={sceneTime}
          field={cloudField}
        />
      )}
      {visibleEvents.map((event) => (
        <LightningEffect key={event.id} event={event} sceneTime={sceneTime} />
      ))}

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
  return (
    <Canvas
      shadows
      className="scene-canvas"
      camera={{
        position: VISUAL_CONFIG.camera.position,
        fov: VISUAL_CONFIG.camera.fov,
        near: 0.1,
        far: 40,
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
