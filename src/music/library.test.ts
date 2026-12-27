import { describe, expect, it } from 'vitest'
import { artistFromFileName, isAudioFile, mergeMetadata, titleFromFileName } from './domain'
import { importSongs } from './library'

const file = (name: string, type = 'audio/mpeg') => new File(['audio'], name, { type, lastModified: 10 })

describe('song domain', () => {
  it('accepts audio MIME types and known extensions', () => {
    expect(isAudioFile(file('track.bin', 'audio/ogg'))).toBe(true)
    expect(isAudioFile(file('track.flac', ''))).toBe(true)
    expect(isAudioFile(file('notes.txt', 'text/plain'))).toBe(false)
  })

  it('derives conservative title and artist from filenames', () => {
    expect(titleFromFileName('Aretha Franklin - Respect.mp3')).toBe('Respect')
    expect(artistFromFileName('Aretha Franklin - Respect.mp3')).toBe('Aretha Franklin')
    expect(titleFromFileName('ambient_loop.wav')).toBe('ambient loop')
  })

  it('keeps local values ahead of remote values', () => {
    expect(mergeMetadata({ title: 'Local title' }, { title: 'Remote title', album: 'Album' })).toEqual({ title: 'Local title', album: 'Album' })
  })
})

describe('importSongs', () => {
  it('publishes local records before enrichment settles and survives provider failures', async () => {
    const updates: string[] = []
    const source = { select: async () => [{ file: file('Artist - Song.mp3') }] }
    const reader = { read: async () => ({ title: 'Song', artist: 'Artist' }) }
    const enrichers = [
      { enrich: async () => { await new Promise(resolve => setTimeout(resolve, 5)); return { album: 'Album' } } },
      { enrich: async () => { throw new Error('provider offline') } },
    ]
    const result = await importSongs({ source, reader, enrichers }, song => updates.push(song.album ? 'enriched' : 'local'))
    expect(result).toEqual({ imported: 1, skipped: 0 })
    expect(updates).toEqual(['local', 'enriched'])
  })

  it('lets a catalog match replace the placeholder artist but never the local audio', async () => {
    const updates: Array<{ artist: string; genre?: string; artworkUrl?: string; audioUrl?: string }> = []
    const source = { select: async () => [{ file: file('Untitled.mp3') }] }
    const reader = { read: async () => ({ title: 'Song' }) }
    const enrichers = [{ enrich: async () => ({ artist: 'Real Artist', genre: 'Jazz', artworkUrl: 'https://img.example/c.jpg', audioUrl: 'https://audio.example/preview.m4a' }) }]
    await importSongs({ source, reader, enrichers }, song => updates.push(song))

    expect(updates[0].artist).toBe('Local file')
    expect(updates[1]).toMatchObject({ artist: 'Real Artist', genre: 'Jazz', artworkUrl: 'https://img.example/c.jpg' })
    expect(updates[1].audioUrl).toBe(updates[0].audioUrl)
  })
})
