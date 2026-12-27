import { afterEach, describe, expect, it, vi } from 'vitest'
import { defaultConfig, loadConfig } from './config'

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

  it('uses defaults when the local-shell value is not an object', () => {
    vi.stubGlobal('window', { __SIDE_A_CONFIG__: ['not', 'an', 'object'] })

    expect(loadConfig()).toEqual(defaultConfig)
  })
})
