import { useCallback, useEffect, useMemo } from 'react'
import { Html } from '@react-three/drei'
import type { ThreeEvent } from '@react-three/fiber'
import * as THREE from 'three'
import type { CountyActivity } from '../counties/countyAggregation'
import { VISUAL_CONFIG } from '../config/visualConfig'
import { sampleTerrainHeight } from '../geography/elevationGrid'
import {
  createStateBoundaryPositions,
  createStateTerrainGeometry,
} from '../geography/nationalGeometry'
import type {
  GeographicProjection as SceneProjection,
  NationalOverviewRenderConfig,
  NationalStateFeature,
} from '../geography/nationalTypes'
import type { ElevationGrid, ResolvedGeographyConfig } from '../geography/types'
import type {
  CountyFeatureCollection,
  GeoBoundaryFeatureCollection,
  GeoPosition,
} from '../types/geo'
import type { LightningEvent, Point3, StormCellVisualState } from '../types/lightning'
import {
  projectGeographicCoordinate,
  unprojectGeographicCoordinate,
} from '../utils/geographyGeometry'
import { ActivityField } from './ActivityField'
import { CountyLayer, type CountySelection } from './CountyLayer'

interface StateDetailSurfaceProps {
  boundary: GeoBoundaryFeatureCollection
  config: ResolvedGeographyConfig
  elevationGrid: ElevationGrid
  counties: CountyFeatureCollection | null
  countyActivity: CountyActivity[]
  countySelection: CountySelection | null
  events: LightningEvent[]
  stormCells: StormCellVisualState[]
  sceneTime: number | null
  onStrike: (position: Point3) => void
}

function projectionAdapter(config: ResolvedGeographyConfig): SceneProjection {
  return {
    project: (position) => projectGeographicCoordinate(position, config.projection),
    unproject: (position) => unprojectGeographicCoordinate(position, config.projection),
  }
}

export function StateDetailSurface({
  boundary,
  config,
  elevationGrid,
  counties,
  countyActivity,
  countySelection,
  events,
  stormCells,
  sceneTime,
  onStrike,
}: StateDetailSurfaceProps) {
  const feature = boundary.features[0] as NationalStateFeature | undefined
  const projection = useMemo(() => projectionAdapter(config), [config])
  const elevationAt = useCallback((position: GeoPosition) => (
    sampleTerrainHeight(
      elevationGrid,
      position,
      config.terrainAsset.verticalExaggeration,
    )
  ), [config.terrainAsset.verticalExaggeration, elevationGrid])
  const renderConfig = useMemo<NationalOverviewRenderConfig>(() => ({
    activityWindowMinutes: 15,
    terrainVerticalScale: config.terrainAsset.verticalExaggeration,
    maximumTerrainTriangleEdge: config.terrainAsset.resolution === 'detailed' ? 0.14 : 0.24,
    maximumVisibleFlashes: 240,
    maximumCloudCells: 8,
    cloudsEnabled: true,
    stateBoundaryOpacity: 0.54,
    stateBoundaryHoverOpacity: 0.62,
    terrainSurfaceOffset: 0.006,
  }), [config.terrainAsset.resolution, config.terrainAsset.verticalExaggeration])
  const terrain = useMemo(() => feature ? createStateTerrainGeometry(
    feature,
    projection,
    (longitude, latitude) => sampleTerrainHeight(
      elevationGrid,
      [longitude, latitude],
      1,
    ),
    renderConfig.terrainVerticalScale,
    renderConfig.maximumTerrainTriangleEdge,
  ) : null, [elevationGrid, feature, projection, renderConfig])
  const boundaryPositions = useMemo(() => feature ? createStateBoundaryPositions(
    feature,
    projection,
    (longitude, latitude) => sampleTerrainHeight(elevationGrid, [longitude, latitude], 1),
    renderConfig.terrainVerticalScale,
    renderConfig.terrainSurfaceOffset,
  ) : new Float32Array(), [elevationGrid, feature, projection, renderConfig])
  const surfaceColor = useMemo(() => (
    new THREE.Color(VISUAL_CONFIG.colors.floridaTop)
      .multiplyScalar(VISUAL_CONFIG.florida.surfaceBrightness)
  ), [])

  useEffect(() => () => terrain?.dispose(), [terrain])

  if (!feature || !terrain) return null

  const handleClick = (event: ThreeEvent<MouseEvent>) => {
    event.stopPropagation()
    if (event.delta > 3) return
    onStrike([event.point.x, event.point.y + 0.025, event.point.z])
  }

  return (
    <>
      <group rotation={[-Math.PI / 2, 0, 0]}>
        <mesh
          geometry={terrain}
          renderOrder={0}
          onClick={handleClick}
          onPointerEnter={() => { document.body.style.cursor = 'crosshair' }}
          onPointerLeave={() => { document.body.style.cursor = 'default' }}
        >
          <meshStandardMaterial
            color={surfaceColor}
            emissive={VISUAL_CONFIG.colors.floridaTop}
            emissiveIntensity={0.028}
            metalness={0.025}
            roughness={0.9}
            side={THREE.DoubleSide}
          />
        </mesh>

        {(events.length > 0 || stormCells.length > 0) && (
          <ActivityField
            geometry={terrain}
            events={events}
            clusters={stormCells}
            sceneTime={sceneTime}
            projectionScale={config.projection.scale}
            surfaceOffset={0.012}
          />
        )}

        {counties && (
          <CountyLayer
            counties={counties}
            landBoundary={boundary}
            activity={countyActivity}
            selection={countySelection}
            projection={config.projection}
            elevationAt={elevationAt}
            surfaceOffset={VISUAL_CONFIG.counties.surfaceOffset}
          />
        )}

        <lineSegments renderOrder={3} raycast={() => {}}>
          <bufferGeometry>
            <bufferAttribute attach="attributes-position" args={[boundaryPositions, 3]} />
          </bufferGeometry>
          <lineBasicMaterial
            color={VISUAL_CONFIG.colors.coastline}
            transparent
            opacity={VISUAL_CONFIG.florida.coastlineOpacity}
            depthWrite={false}
          />
        </lineSegments>
      </group>

      {config.majorCities.map((city) => {
        const [x, northing] = projectGeographicCoordinate(city.position, config.projection)
        const height = elevationAt(city.position)
        return (
          <group key={city.name} position={[x, height + 0.045, -northing]}>
            <mesh>
              <sphereGeometry args={[0.014, 8, 6]} />
              <meshBasicMaterial color={VISUAL_CONFIG.colors.coastline} toneMapped={false} />
            </mesh>
            <Html center distanceFactor={10} className="map-city-label">
              {city.name}
            </Html>
          </group>
        )
      })}
    </>
  )
}
