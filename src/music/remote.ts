import type { LocalMetadata } from './domain'
import { knownArtist, pickBestMatch } from './match'
import type { MetadataEnricherPort } from './ports'

type Recording = {
  title?: string
  length?: number
  'first-release-date'?: string
  'artist-credit'?: Array<{ name?: string }>
  releases?: Array<{ id?: string; title?: string }>
}

// Lucene special characters must not let a title change the shape of a query.
const quote = (value: string) => `"${value.replace(/["\\]/g, ' ').trim()}"`

const toMetadata = (recording: Recording): LocalMetadata[] => {
  if (!recording.title) return []
  const release = recording.releases?.[0]
  return [{
    title: recording.title,
    artist: recording['artist-credit']?.[0]?.name,
    album: release?.title,
    year: recording['first-release-date'] ? Number(recording['first-release-date'].slice(0, 4)) || undefined : undefined,
    duration: recording.length ? recording.length / 1000 : undefined,
    // MusicBrainz has no artwork of its own; the Cover Art Archive serves the release's front cover.
    artworkUrl: release?.id ? `https://coverartarchive.org/release/${release.id}/front-500` : undefined,
  }]
}

export class MusicBrainzEnricher implements MetadataEnricherPort {
  constructor(private readonly fetcher: typeof fetch = fetch) {}

  private async query(query: string, limit: number, timeoutMs: number, strict: boolean): Promise<LocalMetadata[]> {
    try {
      const response = await this.fetcher(`https://musicbrainz.org/ws/2/recording?${new URLSearchParams({ query, fmt: 'json', limit: String(limit) })}`, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(timeoutMs) })
      if (!response.ok) {
        if (strict) throw new Error(`MusicBrainz search failed (${response.status})`)
        return []
      }
      const data = await response.json() as { recordings?: Recording[] }
      return (data.recordings ?? []).flatMap(toMetadata)
    } catch (error) {
      if (strict) throw error
      return []
    }
  }

  async searchSongs(query: string, limit = 10): Promise<LocalMetadata[]> {
    return this.query(`recording:${query}`, limit, 8000, false)
  }

  /** Finds the verified recording for a song, or undefined when none matches. */
  async enrich(metadata: LocalMetadata, strict = false): Promise<LocalMetadata | undefined> {
    if (!metadata.title) return undefined
    const artist = knownArtist(metadata.artist)
    const query = [artist && `artist:${quote(artist)}`, `recording:${quote(metadata.title)}`].filter(Boolean).join(' AND ')
    return pickBestMatch({ title: metadata.title, artist }, await this.query(query, 10, 8000, strict))
  }
}
