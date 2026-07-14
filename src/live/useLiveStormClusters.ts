import { useEffect, useState } from 'react'
import type { StormCellVisualState } from '../types/lightning'
import { geoPositionToScene } from '../utils/floridaGeometry'

const CLUSTER_POLL_INTERVAL_MS = 5_000

interface ClusterPayload {
  clusters?: unknown
}

function finiteNumber(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function parseCluster(value: unknown): StormCellVisualState | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  const raw = value as Record<string, unknown>
  const latitude = finiteNumber(raw.latitude)
  const longitude = finiteNumber(raw.longitude)
  const radiusKm = finiteNumber(raw.radiusKm)
  const flashesPerMinute = finiteNumber(raw.flashesPerMinute)
  const activityTrend = finiteNumber(raw.activityTrend)
  if (
    typeof raw.id !== 'string'
    || typeof raw.label !== 'string'
    || latitude === null
    || longitude === null
    || radiusKm === null
    || flashesPerMinute === null
    || activityTrend === null
  ) return null

  const intensity = Math.min(1, Math.max(0.08, 1 - Math.exp(-flashesPerMinute / 2.4)))
  const optionalNumber = (key: string) => finiteNumber(raw[key]) ?? undefined
  const optionalTimestamp = (key: string) => (
    typeof raw[key] === 'string' && Number.isFinite(Date.parse(raw[key] as string))
      ? raw[key] as string
      : undefined
  )

  return {
    id: raw.id,
    label: raw.label,
    latitude,
    longitude,
    position: geoPositionToScene([longitude, latitude]),
    radiusKm: Math.max(5, radiusKm),
    intensity,
    trend: Math.max(-2, Math.min(2, activityTrend)),
    flashes5m: optionalNumber('flashes5m'),
    flashes15m: optionalNumber('flashes15m'),
    flashes60m: optionalNumber('flashes60m'),
    flashesPerMinute,
    firstSeen: optionalTimestamp('firstSeen'),
    lastSeen: optionalTimestamp('lastSeen'),
    movementDirectionDegrees: optionalNumber('movementDirectionDegrees'),
    movementSpeedKph: optionalNumber('movementSpeedKph'),
  }
}

function parseResponse(value: unknown) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return []
  const clusters = (value as ClusterPayload).clusters
  if (!Array.isArray(clusters)) return []
  return clusters.map(parseCluster).filter((cluster): cluster is StormCellVisualState => cluster !== null)
}

export function useLiveStormClusters(enabled: boolean, apiBaseUrl: string) {
  const [clusters, setClusters] = useState<StormCellVisualState[]>([])

  useEffect(() => {
    if (!enabled || !apiBaseUrl) {
      setClusters([])
      return
    }

    let cancelled = false
    const load = async () => {
      try {
        const response = await fetch(`${apiBaseUrl}/clusters`, { cache: 'no-store' })
        if (!response.ok) return
        const parsed = parseResponse(await response.json())
        if (!cancelled) setClusters(parsed)
      } catch {
        // Preserve the last good cluster frame through brief backend interruptions.
      }
    }

    void load()
    const timer = window.setInterval(() => { void load() }, CLUSTER_POLL_INTERVAL_MS)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [apiBaseUrl, enabled])

  return clusters
}
