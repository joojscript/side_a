import type { LocalAudioFile, LocalMetadata, Song } from './domain'

export interface SongSourcePort {
  select(): Promise<readonly LocalAudioFile[]>
}

export interface MetadataReaderPort {
  read(file: File): Promise<LocalMetadata>
}

export interface MetadataEnricherPort {
  enrich(metadata: LocalMetadata): Promise<LocalMetadata | undefined>
}

export type PlaybackEvent =
  | { type: 'loaded'; duration: number }
  | { type: 'time'; elapsed: number; duration: number }
  | { type: 'state'; state: 'playing' | 'paused' | 'stopped' }
  | { type: 'buffering'; buffering: boolean }
  | { type: 'ended' }
  | { type: 'error'; message: string }

export interface AudioPlayerPort {
  load(song: Song): Promise<void>
  play(): Promise<void>
  pause(): void
  stop(): void
  subscribe(listener: (event: PlaybackEvent) => void): () => void
  dispose(): void
}
