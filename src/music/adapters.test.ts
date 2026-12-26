import { describe, expect, it, vi } from 'vitest'
import { BrowserAudioPlayer, ItunesMetadataEnricher } from './adapters'
import type { Song } from './domain'

const song: Song = { id: 'local:one', title: 'One', artist: 'Artist', duration: 1, source: 'local', audioUrl: 'blob:one', karaoke: false, art: 0 }

describe('ItunesMetadataEnricher', () => {
  it('normalizes previews and artwork from a valid response', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({ results: [{ trackName: 'One', artistName: 'Artist', artworkUrl100: 'https://img.example/100x100bb.jpg', previewUrl: 'https://audio.example/preview.m4a', trackTimeMillis: 1200 }] }), { status: 200 }))
    const result = await new ItunesMetadataEnricher(fetcher).enrich({ title: 'One', artist: 'Artist' })
    expect(result).toMatchObject({ audioUrl: 'https://audio.example/preview.m4a', artworkUrl: 'https://img.example/600x600bb.jpg', duration: 1.2 })
  })

  it('returns no enrichment for network and malformed responses', async () => {
    const failed = vi.fn<typeof fetch>().mockRejectedValue(new Error('offline'))
    expect(await new ItunesMetadataEnricher(failed).enrich({ title: 'One' })).toBeUndefined()
    const malformed = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({ results: [{}] }), { status: 200 }))
    expect(await new ItunesMetadataEnricher(malformed).enrich({ title: 'One' })).toBeUndefined()
  })
})

describe('BrowserAudioPlayer', () => {
  class FakeAudio extends EventTarget {
    currentTime = 0
    duration = 0
    ended = false
    preload = ''
    src = ''
    pause() {}
    load() {}
    play() { return Promise.resolve() }
    removeAttribute() {}
  }

  it('surfaces media errors without throwing from the event adapter', () => {
    vi.stubGlobal('Audio', FakeAudio)
    const player = new BrowserAudioPlayer()
    const events: string[] = []
    player.subscribe(event => { if (event.type === 'error') events.push(event.message) })
    const audio = (player as unknown as { audio: HTMLAudioElement }).audio
    audio.dispatchEvent(new Event('error'))
    expect(events).toEqual(['This audio file could not be played.'])
    player.dispose()
  })

  it('keeps imported object URLs valid so local songs can be replayed', async () => {
    vi.stubGlobal('Audio', FakeAudio)
    const revokeObjectURL = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    const player = new BrowserAudioPlayer()
    const second = { ...song, id: 'local:two', audioUrl: 'blob:two' }

    await player.load(song)
    await player.load(second)
    await player.load(song)
    player.dispose()

    expect(revokeObjectURL).not.toHaveBeenCalled()
  })
})
