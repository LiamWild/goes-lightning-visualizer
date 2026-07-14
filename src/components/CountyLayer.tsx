import { useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import type { CountyActivity } from '../counties/countyAggregation'
import { VISUAL_CONFIG } from '../config/visualConfig'
import type {
  CountyFeatureCollection,
  GeoBoundaryFeatureCollection,
  GeoPosition,
} from '../types/geo'
import type { GeographicProjection } from '../geography/types'
import { FLORIDA_PROJECTION } from '../geography/geographyConfig'
import {
  isGeoPointInBoundary,
  projectGeographicCoordinate,
} from '../utils/geographyGeometry'

export interface CountySelection {
  countyId: string
  selectedAt: number
}

interface CountyLayerProps {
  counties: CountyFeatureCollection
  landBoundary: GeoBoundaryFeatureCollection
  activity: CountyActivity[]
  selection: CountySelection | null
  projection?: GeographicProjection
  elevationAt?: (position: GeoPosition) => number
  surfaceOffset?: number
}

interface CountyEdge {
  first: GeoPosition
  second: GeoPosition
  countyIds: Set<string>
}

interface CountyLineGeometry {
  base: Float32Array
  byCounty: Map<string, Float32Array>
}

function edgeKey([firstLongitude, firstLatitude]: GeoPosition, [secondLongitude, secondLatitude]: GeoPosition) {
  const first = `${firstLongitude.toFixed(5)},${firstLatitude.toFixed(5)}`
  const second = `${secondLongitude.toFixed(5)},${secondLatitude.toFixed(5)}`
  return first < second ? `${first}|${second}` : `${second}|${first}`
}

function interpolate(first: GeoPosition, second: GeoPosition, amount: number): GeoPosition {
  return [
    THREE.MathUtils.lerp(first[0], second[0], amount),
    THREE.MathUtils.lerp(first[1], second[1], amount),
  ]
}

function landSections(
  first: GeoPosition,
  second: GeoPosition,
  landBoundary: GeoBoundaryFeatureCollection,
) {
  const result: Array<[GeoPosition, GeoPosition]> = []
  const angularLength = Math.hypot(second[0] - first[0], second[1] - first[1])
  const sections = Math.max(1, Math.ceil(angularLength / 0.0125))

  for (let section = 0; section < sections; section += 1) {
    const start = interpolate(first, second, section / sections)
    const end = interpolate(first, second, (section + 1) / sections)
    const midpoint = interpolate(start, end, 0.5)
    if (!isGeoPointInBoundary(midpoint, landBoundary)) continue
    result.push([start, end])
  }

  return result
}

function buildCountyLines(
  counties: CountyFeatureCollection,
  landBoundary: GeoBoundaryFeatureCollection,
  projection: GeographicProjection,
  elevationAt: (position: GeoPosition) => number,
  surfaceOffset: number,
): CountyLineGeometry {
  const landEdges = new Map<string, CountyEdge>()

  counties.features.forEach((feature) => {
    const polygons = feature.geometry.type === 'Polygon'
      ? [feature.geometry.coordinates]
      : feature.geometry.coordinates

    polygons.forEach((polygon) => {
      polygon.forEach((ring) => {
        for (let index = 1; index < ring.length; index += 1) {
          const first = ring[index - 1]
          const second = ring[index]

          landSections(first, second, landBoundary).forEach(([landStart, landEnd]) => {
            const key = edgeKey(landStart, landEnd)
            const existing = landEdges.get(key)

            if (existing) {
              existing.countyIds.add(feature.properties.GEOID)
            } else {
              landEdges.set(key, {
                first: landStart,
                second: landEnd,
                countyIds: new Set([feature.properties.GEOID]),
              })
            }
          })
        }
      })
    })
  })

  const base: number[] = []
  const byCounty = new Map<string, number[]>()

  landEdges.forEach((edge) => {
    const [firstX, firstY] = projectGeographicCoordinate(edge.first, projection)
    const [secondX, secondY] = projectGeographicCoordinate(edge.second, projection)
    const edgePositions = [
      firstX,
      firstY,
      elevationAt(edge.first) + surfaceOffset,
      secondX,
      secondY,
      elevationAt(edge.second) + surfaceOffset,
    ]

    base.push(...edgePositions)
    edge.countyIds.forEach((countyId) => {
      const positions = byCounty.get(countyId) ?? []
      positions.push(...edgePositions)
      byCounty.set(countyId, positions)
    })
  })

  return {
    base: new Float32Array(base),
    byCounty: new Map(
      [...byCounty].map(([countyId, positions]) => [countyId, new Float32Array(positions)]),
    ),
  }
}

function CountySelectionLine({ positions, selectedAt }: { positions: Float32Array; selectedAt: number }) {
  const material = useRef<THREE.LineBasicMaterial>(null)

  useFrame(() => {
    if (!material.current) return
    const progress = THREE.MathUtils.clamp(
      (performance.now() - selectedAt) / VISUAL_CONFIG.counties.selectionDurationMs,
      0,
      1,
    )
    material.current.opacity = VISUAL_CONFIG.counties.selectionOpacity * (1 - progress) ** 2
  })

  return (
    <lineSegments renderOrder={5} raycast={() => {}}>
      <bufferGeometry>
        <bufferAttribute attach="attributes-position" args={[positions, 3]} />
      </bufferGeometry>
      <lineBasicMaterial
        ref={material}
        color={VISUAL_CONFIG.colors.countySelection}
        transparent
        opacity={VISUAL_CONFIG.counties.selectionOpacity}
        depthWrite={false}
        toneMapped={false}
      />
    </lineSegments>
  )
}

export function CountyLayer({
  counties,
  landBoundary,
  activity,
  selection,
  projection = FLORIDA_PROJECTION,
  elevationAt = () => VISUAL_CONFIG.florida.surfaceZ,
  surfaceOffset = VISUAL_CONFIG.counties.surfaceOffset,
}: CountyLayerProps) {
  const lines = useMemo(
    () => buildCountyLines(
      counties,
      landBoundary,
      projection,
      elevationAt,
      surfaceOffset,
    ),
    [counties, elevationAt, landBoundary, projection, surfaceOffset],
  )
  const activeCounties = activity.filter((county) => (
    county.totals[5] > 0 && lines.byCounty.has(county.countyId)
  ))
  const selectedPositions = selection ? lines.byCounty.get(selection.countyId) : undefined

  return (
    <group>
      <lineSegments renderOrder={4} raycast={() => {}}>
        <bufferGeometry>
          <bufferAttribute attach="attributes-position" args={[lines.base, 3]} />
        </bufferGeometry>
        <lineBasicMaterial
          color={VISUAL_CONFIG.colors.countyBorder}
          transparent
          opacity={VISUAL_CONFIG.counties.borderOpacity}
          depthWrite={false}
          toneMapped={false}
        />
      </lineSegments>

      {activeCounties.map((county) => {
        const positions = lines.byCounty.get(county.countyId)
        if (!positions) return null

        const strikeIntensity = county.totals[5] / VISUAL_CONFIG.counties.glowStrikeScale
        const densityIntensity = county.totals[5]
          / Math.max(county.areaSquareMiles, 0.01)
          / VISUAL_CONFIG.counties.glowDensityScale
        const intensity = THREE.MathUtils.clamp(strikeIntensity + densityIntensity, 0, 1)
        const color = new THREE.Color(VISUAL_CONFIG.colors.countyGlowLow)
          .lerp(new THREE.Color(VISUAL_CONFIG.colors.countyGlowHigh), intensity)
        const opacity = THREE.MathUtils.lerp(
          VISUAL_CONFIG.counties.glowMinimumOpacity,
          VISUAL_CONFIG.counties.glowMaximumOpacity,
          intensity,
        )

        return (
          <lineSegments key={county.countyId} renderOrder={5} raycast={() => {}}>
            <bufferGeometry>
              <bufferAttribute attach="attributes-position" args={[positions, 3]} />
            </bufferGeometry>
            <lineBasicMaterial
              color={color}
              transparent
              opacity={opacity}
              blending={THREE.AdditiveBlending}
              depthWrite={false}
              toneMapped={false}
            />
          </lineSegments>
        )
      })}

      {selection && selectedPositions && (
        <CountySelectionLine
          key={`${selection.countyId}-${selection.selectedAt}`}
          positions={selectedPositions}
          selectedAt={selection.selectedAt}
        />
      )}
    </group>
  )
}
