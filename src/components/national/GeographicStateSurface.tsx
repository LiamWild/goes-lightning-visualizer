import { useEffect, useMemo } from 'react'
import type { ThreeEvent } from '@react-three/fiber'
import * as THREE from 'three'
import { VISUAL_CONFIG } from '../../config/visualConfig'
import {
  createStateBoundaryPositions,
  createStateTerrainGeometry,
} from '../../geography/nationalGeometry'
import type {
  GeographicProjection,
  NationalOverviewRenderConfig,
  NationalStateFeature,
  TerrainElevationSampler,
} from '../../geography/nationalTypes'

export interface GeographicStateSurfaceProps {
  feature: NationalStateFeature
  projection: GeographicProjection
  elevationSampler: TerrainElevationSampler
  config: NationalOverviewRenderConfig
  activityStrength: number
  hovered: boolean
  selected?: boolean
  onHoverChange?: (hovered: boolean) => void
  onSelect?: () => void
}

export function GeographicStateSurface({
  feature,
  projection,
  elevationSampler,
  config,
  activityStrength,
  hovered,
  selected = false,
  onHoverChange,
  onSelect,
}: GeographicStateSurfaceProps) {
  const terrain = useMemo(() => createStateTerrainGeometry(
    feature,
    projection,
    elevationSampler,
    config.terrainVerticalScale,
    config.maximumTerrainTriangleEdge,
  ), [
    config.maximumTerrainTriangleEdge,
    config.terrainVerticalScale,
    elevationSampler,
    feature,
    projection,
  ])
  const boundaryPositions = useMemo(() => createStateBoundaryPositions(
    feature,
    projection,
    elevationSampler,
    config.terrainVerticalScale,
    config.terrainSurfaceOffset,
  ), [
    config.terrainSurfaceOffset,
    config.terrainVerticalScale,
    elevationSampler,
    feature,
    projection,
  ])
  const colors = useMemo(() => {
    const surface = new THREE.Color(VISUAL_CONFIG.colors.floridaTop)
    if (hovered || selected) {
      surface.lerp(new THREE.Color(VISUAL_CONFIG.colors.coastline), selected ? 0.2 : 0.11)
    }
    const activity = new THREE.Color(VISUAL_CONFIG.colors.activityDeepBlue)
      .lerp(new THREE.Color(VISUAL_CONFIG.colors.activityViolet), Math.min(1, activityStrength * 0.76))
      .lerp(new THREE.Color(VISUAL_CONFIG.colors.activityCyan), Math.max(0, activityStrength - 0.62) * 0.42)
    return { surface, activity }
  }, [activityStrength, hovered, selected])

  useEffect(() => () => terrain.dispose(), [terrain])

  const handleClick = (event: ThreeEvent<MouseEvent>) => {
    event.stopPropagation()
    if (event.delta > 3) return
    onSelect?.()
  }

  const handlePointerEnter = (event: ThreeEvent<PointerEvent>) => {
    event.stopPropagation()
    document.body.style.cursor = 'pointer'
    onHoverChange?.(true)
  }

  const handlePointerLeave = (event: ThreeEvent<PointerEvent>) => {
    event.stopPropagation()
    document.body.style.cursor = 'default'
    onHoverChange?.(false)
  }

  return (
    <group rotation={[-Math.PI / 2, 0, 0]}>
      <mesh
        geometry={terrain}
        renderOrder={0}
        onClick={handleClick}
        onPointerEnter={handlePointerEnter}
        onPointerLeave={handlePointerLeave}
      >
        <meshStandardMaterial
          color={colors.surface}
          emissive={colors.activity}
          emissiveIntensity={0.025 + activityStrength * 0.34 + (hovered ? 0.035 : 0)}
          metalness={0.025}
          roughness={0.9}
          side={THREE.DoubleSide}
        />
      </mesh>

      <lineSegments renderOrder={2}>
        <bufferGeometry>
          <bufferAttribute attach="attributes-position" args={[boundaryPositions, 3]} />
        </bufferGeometry>
        <lineBasicMaterial
          color={hovered || selected
            ? VISUAL_CONFIG.colors.countySelection
            : VISUAL_CONFIG.colors.coastline}
          transparent
          opacity={hovered || selected
            ? config.stateBoundaryHoverOpacity
            : config.stateBoundaryOpacity}
          depthWrite={false}
        />
      </lineSegments>
    </group>
  )
}
