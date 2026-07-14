import type { StormCellVisualState } from '../types/lightning'
import type { LightningEvent, LightningSourceId } from '../types/lightning'

export type ConnectionStatus = 'offline' | 'connecting' | 'connected' | 'reconnecting'
export type LightningEventHandler = (event: LightningEvent) => void
export type SourceStatusHandler = (status: ConnectionStatus) => void
export type StormCellHandler = (cells: StormCellVisualState[]) => void

export interface SourceDiagnostics {
  received: number
  duplicates: number
  malformed: number
}

export type SourceDiagnosticsHandler = (diagnostics: SourceDiagnostics) => void

export interface LightningSource {
  readonly name: string
  readonly source: LightningSourceId
  readonly status: ConnectionStatus
  connect(onEvent: LightningEventHandler, onStatus: SourceStatusHandler): void
  disconnect(): void
}

export interface StormCellLightningSource extends LightningSource {
  subscribeCells(onCells: StormCellHandler): () => void
}

export interface DiagnosticLightningSource extends LightningSource {
  subscribeDiagnostics(onDiagnostics: SourceDiagnosticsHandler): () => void
}

export function supportsStormCells(source: LightningSource): source is StormCellLightningSource {
  return 'subscribeCells' in source && typeof source.subscribeCells === 'function'
}


export function supportsDiagnostics(source: LightningSource): source is DiagnosticLightningSource {
  return 'subscribeDiagnostics' in source && typeof source.subscribeDiagnostics === 'function'
}
