import { useEffect, useState } from 'react'
import type { NationalStateActivity } from './nationalTypes'

const POLL_INTERVAL_MS = 5_000

function parseSummary(payload: unknown) {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) return null
  const states = (payload as Record<string, unknown>).states
  if (!Array.isArray(states)) return null
  const result = new Map<string, NationalStateActivity>()

  states.forEach((value) => {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return
    const state = value as Record<string, unknown>
    const totals = state.totals
    if (typeof totals !== 'object' || totals === null || Array.isArray(totals)) return
    const counts = totals as Record<string, unknown>
    const abbreviation = typeof state.abbreviation === 'string' ? state.abbreviation : null
    const name = typeof state.name === 'string' ? state.name : null
    const flashes5m = typeof counts['5'] === 'number' ? counts['5'] : null
    const flashes15m = typeof counts['15'] === 'number' ? counts['15'] : null
    const flashes60m = typeof counts['60'] === 'number' ? counts['60'] : null
    if (
      !abbreviation
      || !name
      || flashes5m === null
      || flashes15m === null
      || flashes60m === null
    ) return

    result.set(abbreviation, {
      stateId: abbreviation,
      stateName: name,
      flashes5m,
      flashes15m,
      flashes60m,
      latestFlashTimestamp: null,
    })
  })

  return result
}

export function useStateActivitySummary(enabled: boolean, apiBaseUrl: string) {
  const [activity, setActivity] = useState<ReadonlyMap<string, NationalStateActivity> | undefined>()

  useEffect(() => {
    if (!enabled || !apiBaseUrl) {
      setActivity(undefined)
      return
    }

    let cancelled = false
    const load = async () => {
      try {
        const response = await fetch(`${apiBaseUrl}/archive/states/summary`, { cache: 'no-store' })
        if (!response.ok) return
        const parsed = parseSummary(await response.json())
        if (!cancelled && parsed) setActivity(parsed)
      } catch {
        // Keep the last good state frame during brief backend interruptions.
      }
    }

    void load()
    const timer = window.setInterval(() => { void load() }, POLL_INTERVAL_MS)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [apiBaseUrl, enabled])

  return activity
}
