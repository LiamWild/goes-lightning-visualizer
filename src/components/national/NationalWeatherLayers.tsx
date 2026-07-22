import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { VISUAL_CONFIG } from '../../config/visualConfig'
import { geographicToNationalScene } from '../../geography/nationalProjection'
import type {
  GeographicProjection,
  NationalCloudCell,
  TerrainElevationSampler,
} from '../../geography/nationalTypes'
import { getLightningIntensity, type LightningEvent } from '../../types/lightning'

interface NationalFlashLayerProps {
  events: LightningEvent[]
  projection: GeographicProjection
  elevationSampler: TerrainElevationSampler
  terrainVerticalScale: number
  sampleTimeMs: number
}

export function NationalFlashLayer({
  events,
  projection,
  elevationSampler,
  terrainVerticalScale,
  sampleTimeMs,
}: NationalFlashLayerProps) {
  const geometry = useMemo(() => {
    const positions = new Float32Array(events.length * 3)
    const colors = new Float32Array(events.length * 3)
    const fresh = new THREE.Color(VISUAL_CONFIG.colors.lightning)
    const old = new THREE.Color(VISUAL_CONFIG.colors.residueViolet)
    events.forEach((event, index) => {
      const [x, y, z] = geographicToNationalScene(
        [event.longitude, event.latitude],
        projection,
        elevationSampler,
        terrainVerticalScale,
      )
      positions.set([x, y + 0.075, z], index * 3)
      const timestamp = Date.parse(event.timestamp)
      const age = Number.isFinite(timestamp) ? Math.max(0, sampleTimeMs - timestamp) : 0
      const recency = 1 - THREE.MathUtils.clamp(age / (15 * 60_000), 0, 1)
      const color = old.clone().lerp(fresh, recency * getLightningIntensity(event))
      colors.set(color.toArray(), index * 3)
    })
    const result = new THREE.BufferGeometry()
    result.setAttribute('position', new THREE.BufferAttribute(positions, 3))
    result.setAttribute('color', new THREE.BufferAttribute(colors, 3))
    result.computeBoundingSphere()
    return result
  }, [elevationSampler, events, projection, sampleTimeMs, terrainVerticalScale])

  useEffect(() => () => geometry.dispose(), [geometry])

  return (
    <points geometry={geometry} frustumCulled={false} renderOrder={6}>
      <pointsMaterial
        color={VISUAL_CONFIG.colors.lightning}
        size={0.072}
        sizeAttenuation
        vertexColors
        transparent
        opacity={0.92}
        depthWrite={false}
        toneMapped={false}
        blending={THREE.AdditiveBlending}
      />
    </points>
  )
}

interface NationalCloudLayerProps {
  cells: NationalCloudCell[]
  projection: GeographicProjection
  elevationSampler: TerrainElevationSampler
  terrainVerticalScale: number
}

export function NationalCloudLayer({
  cells,
  projection,
  elevationSampler,
  terrainVerticalScale,
}: NationalCloudLayerProps) {
  const instances = useRef<THREE.InstancedMesh>(null)
  const scratch = useMemo(() => ({
    matrix: new THREE.Matrix4(),
    position: new THREE.Vector3(),
    rotation: new THREE.Quaternion(),
    scale: new THREE.Vector3(),
    color: new THREE.Color(),
    slate: new THREE.Color(VISUAL_CONFIG.colors.cloudSlate),
    violet: new THREE.Color(VISUAL_CONFIG.colors.cloudViolet),
  }), [])

  useLayoutEffect(() => {
    const mesh = instances.current
    if (!mesh) return
    cells.forEach((cell, index) => {
      const [x, groundY, z] = geographicToNationalScene(
        [cell.longitude, cell.latitude],
        projection,
        elevationSampler,
        terrainVerticalScale,
      )
      scratch.position.set(
        x,
        groundY + VISUAL_CONFIG.clouds.layerHeight * 0.58 + cell.intensity * 0.08,
        z,
      )
      scratch.scale.set(
        0.34 + cell.intensity * 0.4,
        VISUAL_CONFIG.clouds.thickness * (0.46 + cell.intensity * 0.54),
        0.25 + cell.intensity * 0.3,
      )
      scratch.matrix.compose(scratch.position, scratch.rotation, scratch.scale)
      mesh.setMatrixAt(index, scratch.matrix)
      mesh.setColorAt(index, scratch.color.copy(scratch.slate).lerp(scratch.violet, cell.intensity * 0.48))
    })
    mesh.count = cells.length
    mesh.instanceMatrix.needsUpdate = true
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
  }, [cells, elevationSampler, projection, scratch, terrainVerticalScale])

  if (cells.length === 0) return null
  return (
    <instancedMesh
      ref={instances}
      args={[undefined, undefined, cells.length]}
      frustumCulled={false}
      renderOrder={4}
    >
      <icosahedronGeometry args={[1, 1]} />
      <meshStandardMaterial
        color={VISUAL_CONFIG.colors.cloudSlate}
        emissive={VISUAL_CONFIG.colors.cloudViolet}
        emissiveIntensity={0.18}
        transparent
        opacity={VISUAL_CONFIG.clouds.opacity}
        depthWrite={false}
        roughness={1}
        vertexColors
      />
    </instancedMesh>
  )
}
