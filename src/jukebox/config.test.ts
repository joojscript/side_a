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
      karaokeEnabled: false,
      defaultMode: 'karaoke',
    } })

    expect(loadConfig()).toEqual({
      ...defaultConfig,
      appName: 'MY SIDE A',
      songsDirectory: '/music/songs',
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

  it('uses defaults when the local-shell value is not an object', () => {
    vi.stubGlobal('window', { __SIDE_A_CONFIG__: ['not', 'an', 'object'] })

    expect(loadConfig()).toEqual(defaultConfig)
  })
})
