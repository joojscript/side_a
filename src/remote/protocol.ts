import type { AppLocale } from '../i18n'

// Wire format shared by the jukebox window (host), the relay server and the
// phone UI. Everything that arrives from a phone is untrusted: it is validated
// here before the jukebox acts on it or renders any of it.

export type SongLite = {
  id: string
  title: string
  artist: string
  album?: string
  year?: number
  duration: number
  artworkUrl?: string
  /** Index of the generated sleeve (0-7) used when there is no artwork. */
  art: number
}

export type RemotePlayback = 'playing' | 'paused' | 'stopped' | 'loading'

export type RemoteState = {
  locale: AppLocale
  mode: 'jukebox' | 'karaoke'
  karaokeAvailable: boolean
  now?: {
    /** Increments for every track that starts, so phones can reset per-song UI. */
    playId: number
    song: SongLite
    state: RemotePlayback
    elapsed: number
    duration: number
    /**
     * False when the track being played does not line up with the song's timed
     * lyrics (a karaoke video is somebody's re-creation). Phones then show the
     * lyrics without following them. Absent means they line up.
     */
    lyricsFit?: boolean
  }
  queue: SongLite[]
  history: SongLite[]
  judging?: { votes: number; average: number }
  result?: { title: string; points: number; judges: number }
  /** Host clock when the snapshot was taken, used to extrapolate `elapsed`. */
  at: number
}

export type RemoteCommand =
  | { type: 'toggle' }
  | { type: 'next' }
  | { type: 'previous' }
  | { type: 'enqueue'; song: SongLite }
  | { type: 'playNext'; song: SongLite }
  | { type: 'playNow'; song: SongLite }
  | { type: 'remove'; index: number; id: string }
  | { type: 'judge'; points: number }
  | { type: 'reveal' }

/** Messages the relay sends to phones over Server-Sent Events. */
export type RemoteEvent =
  | { type: 'status'; hostOnline: boolean }
  | { type: 'state'; state: RemoteState }
  | { type: 'library'; songs: SongLite[] }

/** Messages the relay sends to the jukebox window. */
export type HostEvent =
  | { type: 'command'; clientId: string; command: RemoteCommand }
  | { type: 'remotes'; count: number }

export type Pairing = {
  /** Phone URLs, one per usable network interface. */
  urls: { url: string; address: string; name: string; kind?: 'bonjour' | 'address' }[]
  remotes: number
  error?: string
}

const text = (value: unknown, max: number): string | undefined => {
  if (typeof value !== 'string') return undefined
  // Control characters have no place in a title and can confuse layouts.
  const clean = value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max)
  return clean || undefined
}

const finite = (value: unknown, min: number, max: number): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : undefined

export function safeArtworkUrl(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 500) return undefined
  try {
    const url = new URL(value)
    return url.protocol === 'https:' ? url.href : undefined
  } catch {
    return undefined
  }
}

export function parseSong(value: unknown): SongLite | undefined {
  if (!value || typeof value !== 'object') return undefined
  const input = value as Record<string, unknown>
  const title = text(input.title, 200)
  if (!title) return undefined
  const artist = text(input.artist, 200) ?? 'Unknown artist'
  const year = finite(input.year, 0, 3000)
  return {
    id: text(input.id, 400) ?? `remote:search:${title}:${artist}`,
    title,
    artist,
    album: text(input.album, 200),
    year: year ? Math.round(year) : undefined,
    duration: finite(input.duration, 0, 24 * 3600) ?? 0,
    artworkUrl: safeArtworkUrl(input.artworkUrl),
    art: Math.abs(Math.round(finite(input.art, 0, 7) ?? 0)) % 8,
  }
}

export function parseCommand(value: unknown): RemoteCommand | undefined {
  if (!value || typeof value !== 'object') return undefined
  const input = value as Record<string, unknown>
  switch (input.type) {
    case 'toggle':
    case 'next':
    case 'previous':
    case 'reveal':
      return { type: input.type }
    case 'enqueue':
    case 'playNext':
    case 'playNow': {
      const song = parseSong(input.song)
      return song ? { type: input.type, song } : undefined
    }
    case 'remove': {
      const index = finite(input.index, 0, 10_000)
      const id = text(input.id, 400)
      return index === undefined || !id ? undefined : { type: 'remove', index: Math.floor(index), id }
    }
    case 'judge': {
      const points = finite(input.points, 1, 10)
      return points === undefined ? undefined : { type: 'judge', points: Math.round(points) }
    }
    default:
      return undefined
  }
}

export function parseClientId(value: unknown): string | undefined {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{6,64}$/.test(value) ? value : undefined
}
