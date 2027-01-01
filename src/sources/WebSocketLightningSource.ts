import { LIVE_STREAM_CONFIG } from '../config/liveStreamConfig'
import {
  normalizeLightningEvent,
  parseNoaaLightningEvent,
  type ExternalLightningEvent,
} from './normalizeLightningEvent'
import type {
  ConnectionStatus,
  LightningEventHandler,
  LightningSource,
  SourceDiagnostics,
  SourceDiagnosticsHandler,
  SourceStatusHandler,
} from './types'

const INITIAL_RECONNECT_DELAY_MS = 1_000
const MAX_RECONNECT_DELAY_MS = 30_000
const CONNECT_TIMEOUT_MS = 75_000
const MAX_REMEMBERED_EVENT_IDS = 10_000

interface PlaybackBatch {
  windowStartEpoch: number
  events: ExternalLightningEvent[]
}

export class WebSocketLightningSource implements LightningSource {
  readonly name = 'Live'
  readonly source = 'live' as const
  private currentStatus: ConnectionStatus = 'offline'
  private onEvent: LightningEventHandler | null = null
  private onStatus: SourceStatusHandler | null = null
  private socket: WebSocket | null = null
  private reconnectTimer: number | null = null
  private connectTimer: number | null = null
  private collectionTimer: number | null = null
  private playbackTimer: number | null = null
  private reconnectAttempt = 0
  private stopped = true
  private seenIds = new Set<string>()
  private seenIdOrder: string[] = []
  private diagnostics: SourceDiagnostics = { received: 0, duplicates: 0, malformed: 0 }
  private diagnosticsHandlers = new Set<SourceDiagnosticsHandler>()
  private incomingWindows = new Map<number, ExternalLightningEvent[]>()
  private playbackBatches: PlaybackBatch[] = []
  private currentBatch: PlaybackBatch | null = null
  private currentBatchIndex = 0
  private currentBatchStartedAt = 0
  private readonly url: string

  constructor(url: string) {
    this.url = url.trim()
  }

  get status() {
    return this.currentStatus
  }

  connect(onEvent: LightningEventHandler, onStatus: SourceStatusHandler) {
    this.disconnect()
    this.onEvent = onEvent
    this.onStatus = onStatus
    this.stopped = false
    this.reconnectAttempt = 0
    this.seenIds.clear()
    this.seenIdOrder = []
    this.diagnostics = { received: 0, duplicates: 0, malformed: 0 }
    this.emitDiagnostics()

    if (!this.url) {
      console.warn('Live lightning source is offline: VITE_LIGHTNING_WS_URL is not configured.')
      this.setStatus('offline')
      return
    }

    this.openSocket('connecting')
  }

  subscribeDiagnostics(onDiagnostics: SourceDiagnosticsHandler) {
    this.diagnosticsHandlers.add(onDiagnostics)
    onDiagnostics({ ...this.diagnostics })
    return () => this.diagnosticsHandlers.delete(onDiagnostics)
  }

  disconnect() {
    this.stopped = true
    if (this.reconnectTimer !== null) window.clearTimeout(this.reconnectTimer)
    this.reconnectTimer = null
    this.clearConnectTimer()
    this.clearPlayback()

    if (this.socket) {
      this.socket.onopen = null
      this.socket.onmessage = null
      this.socket.onerror = null
      this.socket.onclose = null
      this.socket.close()
      this.socket = null
    }

    this.setStatus('offline')
    this.onEvent = null
    this.onStatus = null
  }

  private setStatus(status: ConnectionStatus) {
    this.currentStatus = status
    this.onStatus?.(status)
  }

  private openSocket(status: 'connecting' | 'reconnecting') {
    if (this.stopped) return
    this.setStatus(status)

    try {
      const socket = new WebSocket(this.url)
      this.socket = socket
      this.connectTimer = window.setTimeout(() => {
        if (socket === this.socket) socket.close()
      }, CONNECT_TIMEOUT_MS)

      socket.onopen = () => {
        if (socket !== this.socket) return
        this.clearConnectTimer()
        this.reconnectAttempt = 0
        this.setStatus('connected')
      }

      socket.onmessage = (message) => {
        if (socket !== this.socket || typeof message.data !== 'string') return
        this.consumeMessage(message.data)
      }

      socket.onerror = () => {
        if (socket === this.socket) socket.close()
      }

      socket.onclose = () => {
        if (socket !== this.socket) return
        this.clearConnectTimer()
        this.socket = null
        // A queued flash from the old connection cannot confirm the next one.
        this.clearPlayback()
        if (!this.stopped) this.scheduleReconnect()
      }
    } catch (error) {
      console.warn('Unable to open live lightning socket.', error)
      this.scheduleReconnect()
    }
  }

  private clearConnectTimer() {
    if (this.connectTimer !== null) window.clearTimeout(this.connectTimer)
    this.connectTimer = null
  }

  private clearPlayback() {
    if (this.collectionTimer !== null) window.clearTimeout(this.collectionTimer)
    if (this.playbackTimer !== null) window.clearTimeout(this.playbackTimer)
    this.collectionTimer = null
    this.playbackTimer = null
    this.incomingWindows.clear()
    this.playbackBatches = []
    this.currentBatch = null
    this.currentBatchIndex = 0
  }

  private scheduleReconnect() {
    if (this.stopped || this.reconnectTimer !== null) return
    this.setStatus('reconnecting')
    const delay = Math.min(
      INITIAL_RECONNECT_DELAY_MS * 2 ** this.reconnectAttempt,
      MAX_RECONNECT_DELAY_MS,
    )
    this.reconnectAttempt += 1
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null
      this.openSocket('reconnecting')
    }, delay)
  }

  private consumeMessage(data: string) {
    try {
      const decoded: unknown = JSON.parse(data)
      const payloads = Array.isArray(decoded) ? decoded : [decoded]

      payloads.forEach((payload) => {
        const event = parseNoaaLightningEvent(payload)
        if (!event) {
          if (!this.isStatusPayload(payload)) this.diagnostics.malformed += 1
          return
        }
        if (this.seenIds.has(event.id)) {
          this.diagnostics.duplicates += 1
          return
        }

        this.rememberEventId(event.id)
        this.diagnostics.received += 1
        this.collectForTimestampReplay(event)
      })
      this.emitDiagnostics()
    } catch {
      // Ignore malformed messages. A bad provider payload must never stop the scene.
      this.diagnostics.malformed += 1
      this.emitDiagnostics()
    }
  }

  private isStatusPayload(payload: unknown) {
    return typeof payload === 'object'
      && payload !== null
      && !Array.isArray(payload)
      && (payload as Record<string, unknown>).kind === 'status'
  }

  private emitDiagnostics() {
    const snapshot = { ...this.diagnostics }
    this.diagnosticsHandlers.forEach((handler) => handler(snapshot))
  }

  private collectForTimestampReplay(event: ExternalLightningEvent) {
    const eventEpoch = Date.parse(event.timestamp)
    const windowStartEpoch = Math.floor(
      eventEpoch / LIVE_STREAM_CONFIG.sourceBatchDurationMs,
    ) * LIVE_STREAM_CONFIG.sourceBatchDurationMs
    const windowEvents = this.incomingWindows.get(windowStartEpoch) ?? []
    windowEvents.push(event)
    this.incomingWindows.set(windowStartEpoch, windowEvents)

    if (this.collectionTimer !== null) window.clearTimeout(this.collectionTimer)
    this.collectionTimer = window.setTimeout(() => {
      this.collectionTimer = null
      this.flushCollectedBatches()
    }, LIVE_STREAM_CONFIG.collectionQuietPeriodMs)
  }

  private flushCollectedBatches() {
    const batches = [...this.incomingWindows.entries()]
      .sort(([left], [right]) => left - right)
      .map(([windowStartEpoch, events]) => ({
        windowStartEpoch,
        events: [...events].sort((left, right) => (
          Date.parse(left.timestamp) - Date.parse(right.timestamp)
        )),
      }))

    this.incomingWindows.clear()
    this.playbackBatches.push(...batches)
    this.startNextBatch()
  }

  private startNextBatch() {
    if (this.stopped || this.currentBatch || this.playbackTimer !== null) return
    const batch = this.playbackBatches.shift()
    if (!batch) return

    this.currentBatch = batch
    this.currentBatchIndex = 0
    this.currentBatchStartedAt = performance.now()
    this.scheduleCurrentBatchEvent()
  }

  private scheduleCurrentBatchEvent() {
    const batch = this.currentBatch
    if (!batch || this.stopped) return

    if (this.currentBatchIndex >= batch.events.length) {
      const remainingWindowTime = Math.max(
        0,
        LIVE_STREAM_CONFIG.sourceBatchDurationMs
          - (performance.now() - this.currentBatchStartedAt),
      )
      this.playbackTimer = window.setTimeout(() => {
        this.playbackTimer = null
        this.currentBatch = null
        this.currentBatchIndex = 0
        this.startNextBatch()
      }, remainingWindowTime)
      return
    }

    const event = batch.events[this.currentBatchIndex]
    const genuineOffset = Math.max(
      0,
      Math.min(
        LIVE_STREAM_CONFIG.sourceBatchDurationMs,
        Date.parse(event.timestamp) - batch.windowStartEpoch,
      ),
    )
    const delay = Math.max(
      0,
      this.currentBatchStartedAt + genuineOffset - performance.now(),
    )

    this.playbackTimer = window.setTimeout(() => {
      this.playbackTimer = null
      this.onEvent?.(normalizeLightningEvent(event, this.source))
      this.currentBatchIndex += 1
      this.scheduleCurrentBatchEvent()
    }, delay)
  }

  private rememberEventId(id: string) {
    this.seenIds.add(id)
    this.seenIdOrder.push(id)

    if (this.seenIdOrder.length <= MAX_REMEMBERED_EVENT_IDS) return
    const oldestId = this.seenIdOrder.shift()
    if (oldestId) this.seenIds.delete(oldestId)
  }
}
