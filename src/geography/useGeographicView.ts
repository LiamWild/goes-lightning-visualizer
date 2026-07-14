import { useCallback, useEffect, useMemo, useState } from 'react'
import type {
  CountyFeatureCollection,
  GeoBoundaryFeatureCollection,
  StateFeature,
  StateFeatureCollection,
} from '../types/geo'
import {
  loadElevationGrid,
  loadNationalBoundary,
  loadStateBoundary,
  loadStateCounties,
} from './geographyAssets'
import {
  deriveStateDetailConfig,
  findStateFeature,
  USA_GEOGRAPHY_CONFIG,
} from './geographyConfig'
import type { ElevationGrid, ResolvedGeographyConfig } from './types'

interface SelectedStateAssets {
  feature: StateFeature
  boundary: GeoBoundaryFeatureCollection
  counties: CountyFeatureCollection | null
  elevationGrid: ElevationGrid
  config: ResolvedGeographyConfig
}

export function useGeographicView() {
  const [nationalStates, setNationalStates] = useState<StateFeatureCollection | null>(null)
  const [nationalElevationGrid, setNationalElevationGrid] = useState<ElevationGrid | null>(null)
  const [selectedStateId, setSelectedStateId] = useState<string | null>(null)
  const [selectedState, setSelectedState] = useState<SelectedStateAssets | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    setLoading(true)
    Promise.all([
      loadNationalBoundary(),
      loadElevationGrid(USA_GEOGRAPHY_CONFIG),
    ]).then(([states, terrain]) => {
      if (!active) return
      setNationalStates(states)
      setNationalElevationGrid(terrain)
      setError(null)
    }).catch((reason: unknown) => {
      if (!active) return
      console.error(reason)
      setError('Unable to load national geography')
    }).finally(() => {
      if (active) setLoading(false)
    })
    return () => { active = false }
  }, [])

  useEffect(() => {
    if (!selectedStateId || !nationalStates) {
      setSelectedState(null)
      return
    }

    const feature = findStateFeature(nationalStates, selectedStateId)
    if (!feature) {
      setError(`State ${selectedStateId} is not available`)
      setSelectedStateId(null)
      return
    }

    const config = deriveStateDetailConfig(feature)
    let active = true
    setLoading(true)
    Promise.all([
      loadStateBoundary(selectedStateId),
      loadStateCounties(config),
      loadElevationGrid(config),
    ]).then(([boundary, counties, elevationGrid]) => {
      if (!active) return
      setSelectedState({ feature, boundary, counties, elevationGrid, config })
      setError(null)
    }).catch((reason: unknown) => {
      if (!active) return
      console.error(reason)
      setError(`Unable to load ${feature.properties.NAME}`)
      setSelectedStateId(null)
    }).finally(() => {
      if (active) setLoading(false)
    })

    return () => { active = false }
  }, [nationalStates, selectedStateId])

  const selectedStateName = useMemo(() => (
    selectedState?.feature.properties.NAME
      ?? (selectedStateId && nationalStates
        ? findStateFeature(nationalStates, selectedStateId)?.properties.NAME
        : null)
      ?? null
  ), [nationalStates, selectedState, selectedStateId])
  const selectState = useCallback((stateId: string) => {
    setSelectedStateId(stateId.toUpperCase())
  }, [])
  const returnToNational = useCallback(() => {
    setSelectedStateId(null)
    setSelectedState(null)
  }, [])

  return {
    nationalStates,
    nationalElevationGrid,
    selectedStateId,
    selectedState,
    selectedStateName,
    loading,
    error,
    selectState,
    returnToNational,
  }
}
