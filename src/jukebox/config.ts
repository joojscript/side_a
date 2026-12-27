import { normalizeLocale, type AppLocale } from '../i18n'

export type SideAConfig = {
  appName: string
  model: string
  songsDirectory: string
  audioDirectory: string
  locale: AppLocale
  catalogQueries: string[]
  replaceCatalogSources: boolean
  catalogCacheMinutes: number
  catalogMaxSongs: number
  /** How many queued songs get downloaded ahead of time, so they start without waiting. 0 turns it off. */
  preloadAhead: number
  karaokeEnabled: boolean
  demoPlayback: boolean
  defaultMode: 'jukebox' | 'karaoke'
}

export const maxPreloadAhead = 20

export const defaultConfig: SideAConfig = {
  appName: 'THE SIDE A',
  model: 'SA–01',
  songsDirectory: './songs',
  audioDirectory: './audio',
  locale: 'en-US',
  catalogQueries: ['classic rock', 'jazz standards', 'rock and roll classics', 'blues hits', 'soul classics', 'pop classics'],
  replaceCatalogSources: false,
  catalogCacheMinutes: 60,
  catalogMaxSongs: 24,
  preloadAhead: 5,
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
    ...(typeof candidate.locale === 'string' ? { locale: normalizeLocale(candidate.locale) } : {}),
    ...(Array.isArray(candidate.catalogQueries) ? { catalogQueries: candidate.catalogQueries.filter((query): query is string => typeof query === 'string' && Boolean(query.trim())).map(query => query.trim()) } : {}),
    ...(typeof candidate.replaceCatalogSources === 'boolean' ? { replaceCatalogSources: candidate.replaceCatalogSources } : {}),
    ...(typeof candidate.catalogCacheMinutes === 'number' && Number.isFinite(candidate.catalogCacheMinutes) && candidate.catalogCacheMinutes >= 0 ? { catalogCacheMinutes: candidate.catalogCacheMinutes } : {}),
    ...(typeof candidate.catalogMaxSongs === 'number' && Number.isInteger(candidate.catalogMaxSongs) && candidate.catalogMaxSongs > 0 ? { catalogMaxSongs: candidate.catalogMaxSongs } : {}),
    ...(typeof candidate.preloadAhead === 'number' && Number.isInteger(candidate.preloadAhead) && candidate.preloadAhead >= 0 ? { preloadAhead: Math.min(candidate.preloadAhead, maxPreloadAhead) } : {}),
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
