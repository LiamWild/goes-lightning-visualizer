import { useEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { VISUAL_CONFIG } from '../config/visualConfig'
import { getLightningIntensity, type LightningEvent } from '../types/lightning'

interface LightningEffectProps {
  event: LightningEvent
  sceneTime: number | null
}

function hashString(value: string) {
  let hash = 2166136261
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}

function createRandom(seed: number) {
  let state = seed || 1
  return () => {
    state ^= state << 13
    state ^= state >>> 17
    state ^= state << 5
    return (state >>> 0) / 4294967296
  }
}

function createBoltGeometries(event: LightningEvent) {
  const random = createRandom(hashString(event.id))
  const height = VISUAL_CONFIG.strike.boltHeight
  const jaggedness = VISUAL_CONFIG.strike.boltJaggedness
  const segmentCount = 9
  const topLeanX = (random() - 0.5) * jaggedness * 2.6
  const topLeanZ = (random() - 0.5) * jaggedness * 2.6
  const points: THREE.Vector3[] = []

  for (let index = 0; index <= segmentCount; index += 1) {
    const progress = index / segmentCount
    const envelope = Math.sin(Math.PI * progress)
    points.push(new THREE.Vector3(
      topLeanX * (1 - progress) + (random() - 0.5) * jaggedness * envelope,
      height * (1 - progress),
      topLeanZ * (1 - progress) + (random() - 0.5) * jaggedness * envelope,
    ))
  }

  points[points.length - 1].set(0, 0, 0)
  const mainCurve = new THREE.CatmullRomCurve3(points, false, 'centripetal')
  const main = new THREE.TubeGeometry(
    mainCurve,
    segmentCount * 3,
    VISUAL_CONFIG.strike.boltThickness,
    5,
    false,
  )
  const intensity = getLightningIntensity(event)
  const maximumBranches = VISUAL_CONFIG.strike.boltBranchCount
  const branchCount = Math.min(
    maximumBranches,
    Math.max(1, Math.round(intensity * maximumBranches)),
  )
  const branches: THREE.TubeGeometry[] = []

  for (let branchIndex = 0; branchIndex < branchCount; branchIndex += 1) {
    const startIndex = 2 + Math.floor(random() * 4)
    const start = points[startIndex].clone()
    const angle = random() * Math.PI * 2
    const length = jaggedness * (1.25 + random() * 0.9)
    const branchPoints = [start]

    for (let step = 1; step <= 3; step += 1) {
      const progress = step / 3
      branchPoints.push(new THREE.Vector3(
        start.x + Math.cos(angle) * length * progress
          + (random() - 0.5) * jaggedness * 0.32,
        start.y - height * (0.08 + random() * 0.035) * step,
        start.z + Math.sin(angle) * length * progress
          + (random() - 0.5) * jaggedness * 0.32,
      ))
    }

    const branchCurve = new THREE.CatmullRomCurve3(branchPoints, false, 'centripetal')
    branches.push(new THREE.TubeGeometry(
      branchCurve,
      9,
      VISUAL_CONFIG.strike.boltThickness * 0.56,
      4,
      false,
    ))
  }

  return { main, branches }
}

export function LightningEffect({ event, sceneTime }: LightningEffectProps) {
  const mainMaterial = useRef<THREE.MeshBasicMaterial>(null)
  const branchMaterials = useRef<Array<THREE.MeshBasicMaterial | null>>([])
  const contact = useRef<THREE.Mesh>(null)
  const light = useRef<THREE.PointLight>(null)
  const geometry = useMemo(() => createBoltGeometries(event), [event])

  useEffect(() => () => {
    geometry.main.dispose()
    geometry.branches.forEach((branch) => branch.dispose())
  }, [geometry])

  useFrame(() => {
    const elapsedMs = (sceneTime ?? performance.now()) - event.createdAt
    const boltProgress = THREE.MathUtils.clamp(
      elapsedMs / VISUAL_CONFIG.strike.boltDurationMs,
      0,
      1,
    )
    const flash = Math.pow(1 - boltProgress, 4.4)
    const intensity = getLightningIntensity(event)
    const eventStrength = 0.5 + intensity * 0.68
    const boltOpacity = Math.min(1, flash * 1.35 * eventStrength)

    if (mainMaterial.current) mainMaterial.current.opacity = boltOpacity
    branchMaterials.current.forEach((material) => {
      if (material) material.opacity = boltOpacity * 0.68
    })

    if (contact.current) {
      const material = contact.current.material as THREE.MeshBasicMaterial
      material.opacity = Math.min(0.92, flash * eventStrength)
      const contactScale = 0.72 + flash * 0.72 * eventStrength
      contact.current.scale.set(contactScale, contactScale * 0.22, contactScale)
    }

    if (light.current) {
      light.current.intensity = flash * 15 * eventStrength
    }
  })

  return (
    <group position={event.position}>
      <pointLight
        ref={light}
        color={VISUAL_CONFIG.colors.lightning}
        distance={3.2}
        decay={2.3}
        intensity={0}
        position={[0, VISUAL_CONFIG.strike.boltHeight * 0.52, 0]}
      />

      <mesh geometry={geometry.main} renderOrder={8}>
        <meshBasicMaterial
          ref={mainMaterial}
          color={VISUAL_CONFIG.colors.lightning}
          transparent
          opacity={0}
          toneMapped={false}
          depthWrite={false}
          blending={THREE.AdditiveBlending}
        />
      </mesh>

      {geometry.branches.map((branch, index) => (
        <mesh key={`${event.id}-branch-${index}`} geometry={branch} renderOrder={8}>
          <meshBasicMaterial
            ref={(material) => { branchMaterials.current[index] = material }}
            color={VISUAL_CONFIG.colors.lightning}
            transparent
            opacity={0}
            toneMapped={false}
            depthWrite={false}
            blending={THREE.AdditiveBlending}
          />
        </mesh>
      ))}

      <mesh
        ref={contact}
        position={[0, 0.012, 0]}
        scale={[1, 0.22, 1]}
        renderOrder={7}
      >
        <sphereGeometry args={[VISUAL_CONFIG.strike.surfaceContactGlow, 16, 8]} />
        <meshBasicMaterial
          color={VISUAL_CONFIG.colors.lightning}
          transparent
          opacity={0}
          toneMapped={false}
          depthWrite={false}
          blending={THREE.AdditiveBlending}
        />
      </mesh>
    </group>
  )
}
