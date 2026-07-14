import { useEffect, useMemo, useRef } from 'react'
import type { CountyFeatureCollection } from '../types/geo'
import type { LightningEvent } from '../types/lightning'
import { aggregateCountyActivity, buildCountyIndex } from './countyAggregation'

export function useCountyActivity(
  counties: CountyFeatureCollection | null,
  events: LightningEvent[],
  sampleTime: number,
) {
  const index = useMemo(() => counties ? buildCountyIndex(counties) : null, [counties])
  const assignmentCache = useRef(new Map<string, string | null>())
  const sampleTimeBucket = Math.floor(sampleTime / 1_000) * 1_000

  useEffect(() => {
    assignmentCache.current.clear()
  }, [index])

  return useMemo(() => {
    if (!index) return []

    return aggregateCountyActivity(
      events,
      sampleTimeBucket,
      index,
      assignmentCache.current,
      import.meta.env.DEV,
    )
  }, [events, index, sampleTimeBucket])
}
