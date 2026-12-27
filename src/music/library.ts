import { artistFromFileName, localSongId, mergeMetadata, titleFromFileName, type LocalMetadata, type Song } from './domain'
import type { MetadataEnricherPort, MetadataReaderPort, SongSourcePort } from './ports'

export type SongLibraryDependencies = {
  source: SongSourcePort
  reader: MetadataReaderPort
  enrichers?: readonly MetadataEnricherPort[]
}

export async function importSongs(
  dependencies: SongLibraryDependencies,
  onSong: (song: Song) => void,
): Promise<{ imported: number; skipped: number }> {
  const files = await dependencies.source.select()
  let imported = 0
  let skipped = 0
  await Promise.all(files.map(async ({ file, relativePath }, fileIndex) => {
    try {
      const local = await dependencies.reader.read(file)
      // Leave the artist empty when the file name does not give one, so a
      // verified catalog match can fill it in; 'Local file' is only shown.
      const fallback: LocalMetadata = {
        title: local.title || titleFromFileName(file.name),
        artist: local.artist || artistFromFileName(file.name),
      }
      let metadata = mergeMetadata(fallback, local)
      const song: Song = {
        id: localSongId(file, relativePath),
        title: metadata.title || 'Untitled track',
        artist: metadata.artist || 'Local file',
        album: metadata.album,
        year: metadata.year,
        genre: metadata.genre,
        duration: metadata.duration || 0,
        audioUrl: URL.createObjectURL(file),
        source: 'local',
        fileName: relativePath || file.name,
        fileSize: file.size,
        mimeType: file.type,
        karaoke: false,
        art: fileIndex % 8,
        metadataStatus: 'local',
      }
      onSong(song)
      imported++
      if (!dependencies.enrichers?.length) return

      // Providers are independent: publish each successful response as soon as it arrives,
      // while allSettled keeps one outage from cancelling the rest of the reconciliation.
      const enrichments = dependencies.enrichers.map(enricher => enricher.enrich(metadata).then(value => {
        if (value) {
          metadata = mergeMetadata(metadata, value)
          // A local object URL is the authoritative playable source; remote enrichment
          // may add a preview, but must never replace the user's selected file.
          onSong({
            ...song,
            title: metadata.title || song.title,
            artist: metadata.artist || song.artist,
            album: metadata.album,
            year: metadata.year,
            genre: metadata.genre,
            duration: metadata.duration || song.duration,
            artworkUrl: metadata.artworkUrl,
            audioUrl: song.audioUrl,
            metadataStatus: 'enriched',
          })
        }
        return value
      }))
      await Promise.allSettled(enrichments)
    } catch { skipped++ }
  }))
  return { imported, skipped }
}
