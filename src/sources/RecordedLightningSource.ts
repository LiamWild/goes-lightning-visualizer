import { normalizeLightningEvent, parseExternalLightningEvent } from './normalizeLightningEvent'
import type {
  ConnectionStatus,
  LightningEventHandler,
  LightningSource,
  SourceStatusHandler,
} from './types'

export type SourcePlaybackSpeed = 0.5 | 1 | 2 | 4

interface RecordedLightningSourceOptions {
  url: string
  loop?: boolean
  playbackSpeed?: SourcePlaybackSpeed
}

export class RecordedLightningSource implements LightningSource {
  readonly name = 'Recorded'
  readonly source = 'recorded' as const
  private currentStatus: ConnectionStatus = 'offline'
  private onEvent: LightningEventHandler | null = null
  private onStatus: SourceStatusHandler | null = null
  private timers = new Set<number>()
  private abortController: AbortController | null = null
  private iteration = 0
  private readonly sessionId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`
  private readonly url: string
  private readonly loop: boolean
  private readonly playbackSpeed: SourcePlaybackSpeed

  constructor({ url, loop = true, playbackSpeed = 1 }: RecordedLightningSourceOptions) {
    this.url = url
    this.loop = loop
    this.playbackSpeed = playbackSpeed
  }

  get status() {
    return this.currentStatus
  }

  connect(onEvent: LightningEventHandler, onStatus: SourceStatusHandler) {
    this.disconnect()
    this.onEvent = onEvent
    this.onStatus = onStatus
    this.iteration = 0
    this.setStatus('connecting')
    this.abortController = new AbortController()

    void fetch(this.url, { signal: this.abortController.signal })
      .then((response) => {
        if (!response.ok) throw new Error(`Recorded lightning request failed: ${response.status}`)
        return response.json() as Promise<unknown>
      })
      .then((payload) => {
        if (!Array.isArray(payload) || !this.onEvent) throw new Error('Recorded lightning data must be an array')
        const events = payload
          .map(parseExternalLightningEvent)
          .filter((event) => event !== null)
          .sort((left, right) => Date.parse(left.timestamp) - Date.parse(right.timestamp))

        if (events.length === 0) throw new Error('Recorded lightning data contains no valid events')
        this.setStatus('connected')
        this.scheduleIteration(events)
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === 'AbortError') return
        console.warn('Recorded lightning source is offline.', error)
        this.setStatus('offline')
      })
  }

  disconnect() {
    this.abortController?.abort()
    this.abortController = null
    this.timers.forEach((timer) => window.clearTimeout(timer))
    this.timers.clear()
    this.setStatus('offline')
    this.onEvent = null
    this.onStatus = null
  }

  private setStatus(status: ConnectionStatus) {
    this.currentStatus = status
    this.onStatus?.(status)
  }

  private scheduleIteration(events: NonNullable<ReturnType<typeof parseExternalLightningEvent>>[]) {
    if (!this.onEvent) return

    const iteration = this.iteration
    const firstTimestamp = Date.parse(events[0].timestamp)
    const lastTimestamp = Date.parse(events[events.length - 1].timestamp)

    events.forEach((event) => {
      const delay = Math.max(0, Date.parse(event.timestamp) - firstTimestamp) / this.playbackSpeed
      const timer = window.setTimeout(() => {
        this.timers.delete(timer)
        this.onEvent?.(normalizeLightningEvent(
          event,
          this.source,
          performance.now(),
          `${event.id}-${this.sessionId}-loop-${iteration}`,
        ))
      }, delay)
      this.timers.add(timer)
    })

    if (!this.loop) return

    const loopDelay = Math.max(1_000, (lastTimestamp - firstTimestamp) / this.playbackSpeed + 1_200)
    const loopTimer = window.setTimeout(() => {
      this.timers.delete(loopTimer)
      this.iteration += 1
      this.scheduleIteration(events)
    }, loopDelay)
    this.timers.add(loopTimer)
  }
}
