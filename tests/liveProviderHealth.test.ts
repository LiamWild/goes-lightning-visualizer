import assert from 'node:assert/strict'
import test from 'node:test'
import {
  CHECKING_LIVE_HEALTH,
  deriveHttpBaseUrl,
  describeLiveFeed,
  parseLiveProviderHealth,
  requestLiveHealth,
} from '../src/live/liveProviderHealth.ts'

const now = Date.parse('2027-01-01T23:48:53Z')
const observationAt = Date.parse('2027-01-01T23:48:40Z')
const file = 'GLM-L2-LCFA/2027/001/23/OR_GLM-L2-LCFA_G19_s20270012348200_e20270012348400_c20270012348416.nc'

const connection: Parameters<typeof describeLiveFeed>[0] = {
  configured: true,
  connection: 'connected',
  connectedAt: now - 5_000,
  startedAt: now - 30_000,
  health: CHECKING_LIVE_HEALTH,
  latestFlashTimestamp: null,
  latestReceiveTimestamp: null,
  now,
}

function verifiedHealth(fields: Record<string, unknown> = {}, checkedAt = now) {
  const provider = parseLiveProviderHealth({
    status: 'ok',
    mode: 'real',
    provider: {
      name: 'goes-glm',
      status: 'available',
      latestProcessedFile: file,
      mostRecentFlashTimestamp: null,
      ...fields,
    },
  })
  assert.ok(provider)
  return { kind: 'verified', checkedAt, provider } as const
}

test('parses the production health payload, including local offset and GLM observation time', () => {
  const health = verifiedHealth({
    mostRecentFlashTimestamp: '2027-01-01T18:48:24.281683-05:00',
    sourceLatencySeconds: 24.055,
    estimatedLatencySeconds: 25,
  }).provider
  assert.equal(health.latestObservationAt, observationAt)
  assert.equal(health.latestFlashAt, Date.parse('2027-01-01T23:48:24.281Z'))
  assert.equal(health.estimatedLatencySeconds, 24.055)
  assert.equal(verifiedHealth({ sourceLatencySeconds: -1, estimatedLatencySeconds: 25 })
    .provider.estimatedLatencySeconds, 25)
  assert.equal(verifiedHealth({ latestProcessedFile: file.replace('_e2027001', '_e2027366') })
    .provider.latestObservationAt, null)
  assert.equal(deriveHttpBaseUrl('wss://goes-lightning-api.onrender.com/ws/lightning'),
    'https://goes-lightning-api.onrender.com')
})

test('rejects cold-start HTML, unknown statuses, and invalid health shapes', () => {
  for (const payload of [
    '<html>Starting your service</html>',
    { status: 'ok', provider: [] },
    { status: 'ok', provider: { name: 'goes-glm', status: 'ready' } },
    { status: 'ok', mode: 'simulated', provider: { name: 'goes-glm', status: 'available' } },
    { status: 'error', mode: 'real', provider: { name: 'goes-glm', status: 'available' } },
  ]) assert.equal(parseLiveProviderHealth(payload), null)
})

test('distinguishes Render startup, prolonged initial failure, and loss of an established socket', () => {
  const initial = { ...connection, connectedAt: null }
  assert.match(describeLiveFeed({ ...initial, connection: 'connecting' }), /^Connecting/)
  assert.match(describeLiveFeed({ ...initial, connection: 'reconnecting' }), /^Starting lightning service/)
  assert.match(describeLiveFeed({ ...initial, connection: 'reconnecting', now: now + 60_000 }), /^Unable to connect/)
  assert.match(describeLiveFeed({ ...connection, connection: 'reconnecting' }), /^Connection lost/)
})

test('does not call a healthy socket offline when HTTP is blocked or still starting', () => {
  assert.match(describeLiveFeed(connection), /Checking NOAA data/)
  assert.match(describeLiveFeed({ ...connection, health: { kind: 'unverified', detail: 'Request failed' } }), /status unverified/)
  assert.match(describeLiveFeed({ ...connection, health: verifiedHealth({ status: 'starting' }) }), /initializing/)
  assert.match(describeLiveFeed({ ...connection, health: verifiedHealth({ status: 'unavailable' }) }), /data temporarily unavailable/)
  assert.match(describeLiveFeed({ ...connection, health: verifiedHealth({ name: 'simulated' }) }), /source unavailable/)
})

test('recovers after an actual HTTP error or a successful HTML response', async () => {
  const signal = new AbortController().signal
  const url = 'https://example.com/health'
  const unavailable = await requestLiveHealth(url, signal, async () => new Response('', { status: 503 }))
  assert.deepEqual(unavailable, { kind: 'unverified', detail: 'Health endpoint returned HTTP 503' })
  const starting = await requestLiveHealth(url, signal, async () => new Response('<html>Starting</html>'))
  assert.deepEqual(starting, { kind: 'unverified', detail: 'Expected NOAA health data' })
  const recovered = await requestLiveHealth(url, signal, async (_, options) => {
    assert.equal(options?.signal, signal)
    return Response.json({ status: 'ok', mode: 'real', provider: { name: 'goes-glm', status: 'available' } })
  })
  assert.equal(recovered.kind, 'verified')
})

test('reports quiet conditions only with recent processed NOAA observations and flash evidence', () => {
  assert.match(describeLiveFeed({ ...connection, health: verifiedHealth() }), /^No lightning detected/)
  assert.match(describeLiveFeed({ ...connection, health: verifiedHealth({ latestProcessedFile: null }) }), /Waiting for NOAA observations/)
  assert.match(describeLiveFeed({ ...connection, health: verifiedHealth({ mostRecentFlashTimestamp: undefined }) }), /Waiting for live lightning events/)
  assert.match(describeLiveFeed({ ...connection, health: verifiedHealth({ mostRecentFlashTimestamp: new Date(observationAt).toISOString() }) }), /Waiting for live lightning events/)
  assert.match(describeLiveFeed({ ...connection, health: verifiedHealth({}, now - 21_000), connectedAt: now - 30_000 }), /status unverified/)
})

test('identifies delayed observations separately from quiet conditions', () => {
  assert.match(describeLiveFeed({
    ...connection, health: verifiedHealth({ latestProcessedFile: file.replace('2348400', '2345400') }),
  }), /observations delayed/)
  assert.match(describeLiveFeed({ ...connection, health: verifiedHealth({ status: 'degraded' }) }), /observations delayed/)
})

test('recovers on reconnect using fresh health or confirmed NOAA events in the new session', () => {
  const previous = verifiedHealth({ status: 'unavailable' }, now - 1_000)
  const reconnected = { ...connection, connectedAt: now, health: previous }
  assert.match(describeLiveFeed(reconnected), /status unverified/)
  assert.match(describeLiveFeed({ ...reconnected, health: verifiedHealth() }), /^No lightning detected/)

  const packet = {
    ...reconnected, latestReceiveTimestamp: now, latestFlashTimestamp: new Date(observationAt).toISOString(),
  }
  assert.equal(describeLiveFeed(packet), 'Receiving NOAA lightning')
  assert.match(describeLiveFeed({ ...packet, latestReceiveTimestamp: now - 1 }), /status unverified/)
  assert.match(describeLiveFeed({ ...packet, latestFlashTimestamp: new Date(now - 180_000).toISOString() }), /observations delayed/)
})
