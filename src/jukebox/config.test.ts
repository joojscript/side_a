import { afterEach, describe, expect, it, vi } from 'vitest'
import { defaultConfig, loadConfig, maxPreloadAhead, maxSingers } from './config'
import { defaultKeybindings } from './keybindings'

declare global {
  interface Window {
    __SIDE_A_CONFIG__?: unknown
  }
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('loadConfig', () => {
  it('uses built-in defaults in a web build', () => {
    vi.stubGlobal('window', undefined)

    expect(loadConfig()).toEqual(defaultConfig)
  })

  it('merges trusted local-shell overrides with defaults', () => {
    vi.stubGlobal('window', { __SIDE_A_CONFIG__: {
      appName: 'MY SIDE A',
      songsDirectory: '/music/songs',
      locale: 'pt-BR',
      karaokeEnabled: false,
      defaultMode: 'karaoke',
    } })

    expect(loadConfig()).toEqual({
      ...defaultConfig,
      appName: 'MY SIDE A',
      songsDirectory: '/music/songs',
      locale: 'pt-BR',
      karaokeEnabled: false,
      defaultMode: 'karaoke',
    })
  })

  it('ignores invalid values while preserving valid overrides', () => {
    vi.stubGlobal('window', { __SIDE_A_CONFIG__: {
      appName: '  Configured Cabinet  ',
      model: 42,
      songsDirectory: null,
      karaokeEnabled: 'yes',
      demoPlayback: false,
      defaultMode: 'invalid',
    } })

    expect(loadConfig()).toEqual({
      ...defaultConfig,
      appName: 'Configured Cabinet',
      demoPlayback: false,
    })
  })

  it('normalizes supported locales and the es-SP alias', () => {
    vi.stubGlobal('window', { __SIDE_A_CONFIG__: { locale: 'pt_br' } })
    expect(loadConfig().locale).toBe('pt-BR')
    vi.stubGlobal('window', { __SIDE_A_CONFIG__: { locale: 'es-SP' } })
    expect(loadConfig().locale).toBe('es-ES')
    vi.stubGlobal('window', { __SIDE_A_CONFIG__: { locale: 'unsupported' } })
    expect(loadConfig().locale).toBe('en-US')
  })

  it('reads how many queued songs to preload and keeps it sensible', () => {
    expect(defaultConfig.preloadAhead).toBe(5)
    vi.stubGlobal('window', { __SIDE_A_CONFIG__: { preloadAhead: 8 } })
    expect(loadConfig().preloadAhead).toBe(8)
    vi.stubGlobal('window', { __SIDE_A_CONFIG__: { preloadAhead: 0 } })
    expect(loadConfig().preloadAhead).toBe(0)
    vi.stubGlobal('window', { __SIDE_A_CONFIG__: { preloadAhead: 500 } })
    expect(loadConfig().preloadAhead).toBe(maxPreloadAhead)
    for (const invalid of [-1, 2.5, '8', null]) {
      vi.stubGlobal('window', { __SIDE_A_CONFIG__: { preloadAhead: invalid } })
      expect(loadConfig().preloadAhead).toBe(5)
    }
  })

  it('reads who is singing, accepting plain names and per-microphone entries', () => {
    expect(defaultConfig).toMatchObject({ scoring: true, singers: [], scoringLatencyMs: 0 })
    vi.stubGlobal('window', { __SIDE_A_CONFIG__: { singers: ['Maya', { name: ' Jules ', microphone: ' Scarlett ', channel: 1 }, { microphone: 'USB' }, 42, null, { name: 'Rin', channel: -1 }] } })
    expect(loadConfig().singers).toEqual([
      { name: 'Maya' },
      { name: 'Jules', microphone: 'Scarlett', channel: 1 },
      { name: '3', microphone: 'USB' },
      { name: 'Rin' },
    ])
    vi.stubGlobal('window', { __SIDE_A_CONFIG__: { singers: Array.from({ length: 20 }, (_, index) => `S${index}`) } })
    expect(loadConfig().singers).toHaveLength(maxSingers)
  })

  it('keeps the scoring switch and microphone delay within sensible bounds', () => {
    vi.stubGlobal('window', { __SIDE_A_CONFIG__: { scoring: false, scoringLatencyMs: 5000 } })
    expect(loadConfig()).toMatchObject({ scoring: false, scoringLatencyMs: 1000 })
    vi.stubGlobal('window', { __SIDE_A_CONFIG__: { scoring: 'no', scoringLatencyMs: -5 } })
    expect(loadConfig()).toMatchObject({ scoring: true, scoringLatencyMs: 0 })
  })

  it('uses defaults when the local-shell value is not an object', () => {
    vi.stubGlobal('window', { __SIDE_A_CONFIG__: ['not', 'an', 'object'] })

    expect(loadConfig()).toEqual(defaultConfig)
  })

  it('parses keybindings from the file and keeps the default keys for everything else', () => {
    vi.stubGlobal('window', { __SIDE_A_CONFIG__: { keybindings: { mode: 'm', left: '0x41', stop: ['s', 'KeyS'] } } })

    const { keybindings } = loadConfig()
    expect(keybindings.mode).toEqual([{ name: 'm' }])
    expect(keybindings.left).toEqual([{ keyCode: 65 }])
    expect(keybindings.stop).toEqual([{ name: 's' }, { name: 'keys' }])
    expect(keybindings.group).toEqual(defaultKeybindings.group)
  })

  it('falls back to the default keys when keybindings is not an object', () => {
    vi.stubGlobal('window', { __SIDE_A_CONFIG__: { keybindings: 'k' } })

    expect(loadConfig().keybindings).toEqual(defaultKeybindings)
  })
})
