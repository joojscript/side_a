export type SideAConfig = {
  appName: string
  model: string
  songsDirectory: string
  audioDirectory: string
  karaokeEnabled: boolean
  demoPlayback: boolean
  defaultMode: 'jukebox' | 'karaoke'
}

export const defaultConfig: SideAConfig = {
  appName: 'THE SIDE A',
  model: 'SA–01',
  songsDirectory: './songs',
  audioDirectory: './audio',
  karaokeEnabled: true,
  demoPlayback: true,
  defaultMode: 'jukebox',
}

const isMode = (value: unknown): value is SideAConfig['defaultMode'] =>
  value === 'jukebox' || value === 'karaoke'

declare global {
  interface Window {
    __SIDE_A_CONFIG__?: unknown
  }
}

const mergeConfig = (value: unknown): SideAConfig => {
  if (!value || typeof value !== 'object') return defaultConfig
  const candidate = value as Partial<SideAConfig>
  return {
    ...defaultConfig,
    ...(typeof candidate.appName === 'string' && candidate.appName.trim() ? { appName: candidate.appName.trim() } : {}),
    ...(typeof candidate.model === 'string' && candidate.model.trim() ? { model: candidate.model.trim() } : {}),
    ...(typeof candidate.songsDirectory === 'string' ? { songsDirectory: candidate.songsDirectory } : {}),
    ...(typeof candidate.audioDirectory === 'string' ? { audioDirectory: candidate.audioDirectory } : {}),
    ...(typeof candidate.karaokeEnabled === 'boolean' ? { karaokeEnabled: candidate.karaokeEnabled } : {}),
    ...(typeof candidate.demoPlayback === 'boolean' ? { demoPlayback: candidate.demoPlayback } : {}),
    ...(isMode(candidate.defaultMode) ? { defaultMode: candidate.defaultMode } : {}),
  }
}

/**
 * Web builds intentionally use defaults. A trusted local/native shell may
 * read a local config file and set window.__SIDE_A_CONFIG__ before booting.
 */
export function loadConfig(): SideAConfig {
  return mergeConfig(typeof window === 'undefined' ? undefined : window.__SIDE_A_CONFIG__)
}
