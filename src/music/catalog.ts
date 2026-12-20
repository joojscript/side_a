import { QueryClient } from '@tanstack/react-query'
import type { LocalMetadata, Song } from './domain'
import { ItunesMetadataEnricher } from './adapters'
import { MusicBrainzEnricher } from './remote'

export const defaultCatalogQueries = [
  'The Beatles',
  'Elvis Presley',
  'Miles Davis',
  'Aretha Franklin',
  'Bob Dylan',
  'classic rock',
  'jazz standards',
  'rock and roll classics',
  'blues hits',
  'soul classics',
  'pop classics',
] as const

export type CatalogConfig = {
  queries: readonly string[]
  replaceSources?: boolean
  cacheMinutes: number
  maxSongs: number
}

type CatalogSource = {
  name: string
  search: (query: string, limit: number) => Promise<LocalMetadata[]>
}

export const catalogQueryClient = new QueryClient({ defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } } })
const effectiveQueries = (config: CatalogConfig) => config.replaceSources ? config.queries : [...defaultCatalogQueries, ...config.queries]

const sources = (): CatalogSource[] => {
  const itunes = new ItunesMetadataEnricher()
  const musicBrainz = new MusicBrainzEnricher()
  return [
    { name: 'iTunes', search: (query, limit) => itunes.searchSongs(query, limit) },
    { name: 'MusicBrainz', search: (query, limit) => musicBrainz.searchSongs(query, limit) },
    { name: 'iTunes artist catalog', search: (query, limit) => itunes.searchSongs(`${query} greatest hits`, limit) },
  ]
}

const toSong = (metadata: LocalMetadata, index: number, source: string): Song => ({
  id: `remote:${source}:${metadata.title}:${metadata.artist ?? ''}`,
  title: metadata.title!,
  artist: metadata.artist ?? 'Unknown artist',
  album: metadata.album,
  year: metadata.year,
  genre: metadata.genre,
  duration: metadata.duration ?? 0,
  artworkUrl: metadata.artworkUrl,
  audioUrl: metadata.audioUrl,
  source: 'remote',
  karaoke: Boolean(metadata.audioUrl),
  art: index % 8,
  metadataStatus: metadata.audioUrl ? 'enriched' : 'unavailable',
})

export async function loadCatalog(
  config: CatalogConfig,
  _enricher?: unknown,
  force = false,
  onSong?: (song: Song, source: string) => void,
): Promise<Song[]> {
  const queries = [...new Set(effectiveQueries(config).map(query => query.trim()).filter(Boolean))]
  const key = ['catalog-v7', queries, config.maxSongs]
  const cached = catalogQueryClient.getQueryData<Song[]>(key)
  if (!force && cached && cached.length > 0) {
    // QueryClient cache is separate from the jukebox library state. Replay
    // cached records so a fresh connect() still renders the cached catalog.
    cached.forEach(song => onSong?.(song, 'cache'))
    return cached
  }
  // Never treat an empty response as a usable cache entry. This also repairs
  // empty entries created by earlier catalog implementations.
  catalogQueryClient.removeQueries({ queryKey: key })
  try {
    return await catalogQueryClient.fetchQuery({
      queryKey: key,
      staleTime: config.cacheMinutes * 60_000,
      gcTime: config.cacheMinutes * 60_000,
      queryFn: async () => {
      const catalogSources = sources()
      const limit = Math.max(1, Math.ceil(config.maxSongs / Math.max(1, queries.length)))
      const found: Song[] = []
      const seen = new Set<string>()
      const publish = (metadata: LocalMetadata, source: string) => {
        if (!metadata.title || !metadata.audioUrl) return
        const song = toSong(metadata, found.length, source)
        if (seen.has(`${metadata.title}:${metadata.artist ?? ''}`) || found.length >= config.maxSongs) return
        seen.add(`${metadata.title}:${metadata.artist ?? ''}`)
        found.push(song)
        onSong?.(song, source)
      }
      // Every provider/query pair starts together. Each completion publishes
      // immediately instead of waiting for the slowest source.
      await Promise.all(catalogSources.flatMap(source => queries.map(query => source.search(query, limit).then(results => {
        results.forEach(result => publish(result, source.name))
      }).catch(() => undefined))))
      // TanStack Query caches resolved values. Throw on an empty result so the
      // query is rejected and no empty list can remain in the cache.
      if (!found.length) throw new Error('Catalog sources returned no playable songs')
        return found
      },
    })
  } finally {
    const state = catalogQueryClient.getQueryState<Song[]>(key)
    if (!state?.data || state.data.length === 0) catalogQueryClient.removeQueries({ queryKey: key })
  }
}

export function clearCatalogCache(config: CatalogConfig) {
  const queries = [...new Set(effectiveQueries(config).map(query => query.trim()).filter(Boolean))]
  catalogQueryClient.removeQueries({ queryKey: ['catalog-v7', queries, config.maxSongs] })
}
