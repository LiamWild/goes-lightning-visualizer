import { useMemo } from 'react'
import type { ThreeEvent } from '@react-three/fiber'
import * as THREE from 'three'
import type { CountyActivity } from '../counties/countyAggregation'
import { VISUAL_CONFIG } from '../config/visualConfig'
import type { CountyFeatureCollection, FloridaFeatureCollection, GeoLinearRing } from '../types/geo'
import type { LightningEvent, Point3, StormCellVisualState } from '../types/lightning'
import { projectFloridaCoordinate } from '../utils/floridaGeometry'
import { ActivityField } from './ActivityField'
import { CountyLayer, type CountySelection } from './CountyLayer'

interface FloridaSurfaceProps {
  boundary: FloridaFeatureCollection
  counties: CountyFeatureCollection | null
  countyActivity: CountyActivity[]
  countySelection: CountySelection | null
  events: LightningEvent[]
  stormCells: StormCellVisualState[]
  sceneTime: number | null
  onStrike: (position: Point3) => void
}

function ringToPath(ring: GeoLinearRing) {
  const path = new THREE.Path()
  const [first, ...rest] = ring.map(projectFloridaCoordinate)

  path.moveTo(first[0], first[1])
  rest.forEach(([x, y]) => path.lineTo(x, y))
  path.closePath()
  return path
}

export function FloridaSurface({
  boundary,
  counties,
  countyActivity,
  countySelection,
  events,
  stormCells,
  sceneTime,
  onStrike,
}: FloridaSurfaceProps) {
  const surfaceColor = useMemo(() => (
    new THREE.Color(VISUAL_CONFIG.colors.floridaTop)
      .multiplyScalar(VISUAL_CONFIG.florida.surfaceBrightness)
  ), [])
  const coastlineColor = useMemo(() => (
    new THREE.Color(VISUAL_CONFIG.colors.coastline)
      .multiplyScalar(VISUAL_CONFIG.florida.coastlineBrightness)
  ), [])
  const shapes = useMemo(() => (
    boundary.features[0].geometry.coordinates.map(([outer, ...holes]) => {
      const shape = new THREE.Shape()
      const outerPath = ringToPath(outer)

      shape.curves = outerPath.curves
      shape.currentPoint.copy(outerPath.currentPoint)
      holes.forEach((hole) => shape.holes.push(ringToPath(hole)))
      return shape
    })
  ), [boundary])

  const coastlinePositions = useMemo(() => {
    const vertices: number[] = []
    const lineHeight = VISUAL_CONFIG.florida.surfaceZ + VISUAL_CONFIG.florida.coastlineOffset

    boundary.features[0].geometry.coordinates.forEach(([outer]) => {
      const points = outer.map(projectFloridaCoordinate)
      for (let index = 1; index < points.length; index += 1) {
        const previous = points[index - 1]
        const current = points[index]
        vertices.push(previous[0], previous[1], lineHeight)
        vertices.push(current[0], current[1], lineHeight)
      }
    })

    return new Float32Array(vertices)
  }, [boundary])

  const handleClick = (event: ThreeEvent<MouseEvent>) => {
    event.stopPropagation()
    if (event.delta > 3) return
    onStrike([event.point.x, event.point.y + 0.025, event.point.z])
  }

  return (
    <group rotation={[-Math.PI / 2, 0, 0]} position={[0, VISUAL_CONFIG.florida.baseHeight, 0]}>
      <mesh
        castShadow
        receiveShadow
        position={[0, 0, VISUAL_CONFIG.florida.surfaceZ]}
        renderOrder={0}
        onClick={handleClick}
        onPointerEnter={() => { document.body.style.cursor = 'crosshair' }}
        onPointerLeave={() => { document.body.style.cursor = 'default' }}
      >
        <shapeGeometry args={[shapes]} />
        <meshStandardMaterial
          color={surfaceColor}
          emissive={VISUAL_CONFIG.colors.floridaTop}
          emissiveIntensity={0.035}
          metalness={0.04}
          roughness={0.88}
        />
      </mesh>

      <ActivityField
        shapes={shapes}
        events={events}
        clusters={stormCells}
        sceneTime={sceneTime}
      />

      {counties && (
        <CountyLayer
          counties={counties}
          landBoundary={boundary}
          activity={countyActivity}
          selection={countySelection}
        />
      )}

      <lineSegments renderOrder={2}>
        <bufferGeometry>
          <bufferAttribute attach="attributes-position" args={[coastlinePositions, 3]} />
        </bufferGeometry>
        <lineBasicMaterial
          color={coastlineColor}
          transparent
          opacity={VISUAL_CONFIG.florida.coastlineOpacity}
          depthWrite={false}
        />
      </lineSegments>
    </group>
  )
}
