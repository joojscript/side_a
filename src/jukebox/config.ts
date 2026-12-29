import { normalizeLocale, type AppLocale } from '../i18n'
import { defaultKeybindings, normalizeKeybindings, type KeyBindings } from './keybindings'

/** One person singing: which microphone (and channel) is theirs. */
export type SingerConfig = { name: string; microphone?: string; channel?: number }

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
  /** Grade karaoke performances from the microphone. */
  scoring: boolean
  /** Who is singing. Empty means one singer on the default microphone. */
  singers: SingerConfig[]
  /** How late the microphone hears the song, in milliseconds (speakers, Bluetooth). */
  scoringLatencyMs: number
  demoPlayback: boolean
  defaultMode: 'jukebox' | 'karaoke'
  /** The keys that drive the cabinet, already parsed (see keybindings.ts for what `config.json` accepts). */
  keybindings: KeyBindings
}

export const maxPreloadAhead = 20
export const maxSingers = 8

const singersFrom = (value: unknown): SingerConfig[] => {
  if (!Array.isArray(value)) return []
  return value.slice(0, maxSingers).flatMap((item, index): SingerConfig[] => {
    // A bare string is just a name, on the default microphone.
    const candidate = typeof item === 'string' ? { name: item } : item as Partial<SingerConfig> | null
    if (!candidate || typeof candidate !== 'object') return []
    const name = typeof candidate.name === 'string' && candidate.name.trim() ? candidate.name.trim().slice(0, 24) : `${index + 1}`
    return [{
      name,
      ...(typeof candidate.microphone === 'string' && candidate.microphone.trim() ? { microphone: candidate.microphone.trim() } : {}),
      ...(typeof candidate.channel === 'number' && Number.isInteger(candidate.channel) && candidate.channel >= 0 && candidate.channel < 32 ? { channel: candidate.channel } : {}),
    }]
  })
}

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
  scoring: true,
  singers: [],
  scoringLatencyMs: 0,
  demoPlayback: true,
  defaultMode: 'jukebox',
  keybindings: defaultKeybindings,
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
    ...(typeof candidate.scoring === 'boolean' ? { scoring: candidate.scoring } : {}),
    ...(Array.isArray(candidate.singers) ? { singers: singersFrom(candidate.singers) } : {}),
    ...(typeof candidate.scoringLatencyMs === 'number' && Number.isFinite(candidate.scoringLatencyMs) ? { scoringLatencyMs: Math.min(1000, Math.max(0, candidate.scoringLatencyMs)) } : {}),
    ...(typeof candidate.demoPlayback === 'boolean' ? { demoPlayback: candidate.demoPlayback } : {}),
    ...(isMode(candidate.defaultMode) ? { defaultMode: candidate.defaultMode } : {}),
    // The file holds key names and codes; they are parsed here, so the rest of the app only sees matchers.
    ...('keybindings' in candidate ? { keybindings: normalizeKeybindings(candidate.keybindings) } : {}),
  }
}

/**
 * Web builds intentionally use defaults. A trusted local/native shell may
 * read a local config file and set window.__SIDE_A_CONFIG__ before booting.
 */
export function loadConfig(): SideAConfig {
  return mergeConfig(typeof window === 'undefined' ? undefined : window.__SIDE_A_CONFIG__)
}
