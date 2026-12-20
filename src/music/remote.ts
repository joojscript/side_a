import type { LocalMetadata } from './domain'
import type { MetadataEnricherPort } from './ports'

export class MusicBrainzEnricher implements MetadataEnricherPort {
  constructor(private readonly fetcher: typeof fetch = fetch) {}
  async searchSongs(query: string, limit = 10): Promise<LocalMetadata[]> {
    try {
      const response = await this.fetcher(`https://musicbrainz.org/ws/2/recording?${new URLSearchParams({ query: `recording:${query}`, fmt: 'json', limit: String(limit) })}`, { headers: { Accept: 'application/json', 'User-Agent': 'SideA/1.0 (music catalog)' }, signal: AbortSignal.timeout(8000) })
      if (!response.ok) return []
      const data = await response.json() as { recordings?: Array<{ title?: string; 'first-release-date'?: string; 'artist-credit'?: Array<{ name?: string }>; releases?: Array<{ title?: string }> }> }
      return (data.recordings ?? []).flatMap(recording => recording.title ? [{ title: recording.title, artist: recording['artist-credit']?.[0]?.name, album: recording.releases?.[0]?.title, year: recording['first-release-date'] ? Number(recording['first-release-date'].slice(0, 4)) : undefined }] : [])
    } catch { return [] }
  }
  async enrich(metadata: LocalMetadata): Promise<LocalMetadata | undefined> {
    if (!metadata.title) return undefined
    const query = [metadata.artist && `artist:${metadata.artist}`, `recording:${metadata.title}`].filter(Boolean).join(' AND ')
    try {
      const response = await this.fetcher(`https://musicbrainz.org/ws/2/recording?${new URLSearchParams({ query, fmt: 'json', limit: '1' })}`, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(5000) })
      if (!response.ok) return undefined
      const data = await response.json() as { recordings?: Array<{ title?: string; 'first-release-date'?: string; 'artist-credit'?: Array<{ name?: string }>; releases?: Array<{ title?: string }> }> }
      const match = data.recordings?.[0]
      if (!match?.title) return undefined
      return { title: match.title, artist: match['artist-credit']?.[0]?.name, album: match.releases?.[0]?.title, year: match['first-release-date'] ? Number(match['first-release-date'].slice(0, 4)) : undefined }
    } catch { return undefined }
  }
}
