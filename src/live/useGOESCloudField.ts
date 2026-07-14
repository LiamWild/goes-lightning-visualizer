import { useEffect, useState } from 'react'

export interface GOESCloudField {
  source: 'goes-abi'
  status: 'available'
  observedAt: string
  fetchedAt: string
  latencySeconds: number
  width: number
  height: number
  bounds: {
    minLongitude: number
    maxLongitude: number
    minLatitude: number
    maxLatitude: number
  }
  density: number[]
  topHeightMeters: number[]
}

function parseCloudField(value: unknown): GOESCloudField | null {
  if (!value || typeof value !== 'object') return null
  const payload = value as Partial<GOESCloudField>
  if (
    payload.source !== 'goes-abi'
    || payload.status !== 'available'
    || typeof payload.observedAt !== 'string'
    || typeof payload.fetchedAt !== 'string'
    || typeof payload.latencySeconds !== 'number'
    || !Number.isInteger(payload.width)
    || !Number.isInteger(payload.height)
    || !payload.bounds
    || !Array.isArray(payload.density)
    || !Array.isArray(payload.topHeightMeters)
  ) return null

  const expectedLength = payload.width! * payload.height!
  if (
    expectedLength <= 0
    || payload.density.length !== expectedLength
    || payload.topHeightMeters.length !== expectedLength
    || payload.density.some((entry) => typeof entry !== 'number' || !Number.isFinite(entry))
    || payload.topHeightMeters.some((entry) => typeof entry !== 'number' || !Number.isFinite(entry))
  ) return null

  return payload as GOESCloudField
}

export function useGOESCloudField(enabled: boolean, apiBaseUrl: string) {
  const [field, setField] = useState<GOESCloudField | null>(null)

  useEffect(() => {
    if (!enabled || !apiBaseUrl) {
      setField(null)
      return
    }

    let cancelled = false
    const load = async () => {
      try {
        const response = await fetch(`${apiBaseUrl}/clouds/current`, { cache: 'no-store' })
        if (!response.ok) return
        const next = parseCloudField(await response.json())
        if (!cancelled && next) setField(next)
      } catch {
        // Keep the last valid field during a transient backend or satellite gap.
      }
    }

    void load()
    const timer = window.setInterval(() => { void load() }, 30_000)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [apiBaseUrl, enabled])

  return field
}
