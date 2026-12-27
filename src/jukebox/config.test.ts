import { afterEach, describe, expect, it, vi } from 'vitest'
import { defaultConfig, loadConfig, maxPreloadAhead } from './config'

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

  it('uses defaults when the local-shell value is not an object', () => {
    vi.stubGlobal('window', { __SIDE_A_CONFIG__: ['not', 'an', 'object'] })

    expect(loadConfig()).toEqual(defaultConfig)
  })
})
