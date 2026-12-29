import { ItunesMetadataEnricher } from '../music/adapters'
import { findLyrics } from '../music/lyrics-server'
import { normalizeLocale } from '../i18n'
import { eventStream, getHub } from './hub'
import { lanAddresses } from './network'
import {
  parseClientId,
  parseCommand,
  parseSong,
  type Pairing,
  type RemoteState,
  type SongLite,
} from './protocol'

export type RemoteContext = {
  /** True when the request arrived on the network-facing listener. */
  lan: boolean
  /** Remote address, used to throttle wrong pairing codes. */
  source: string
  /** Opens the network listener and returns its port (loopback callers only). */
  startLan?: (localOrigin: string) => Promise<number>
}

const MAX_STATE_BYTES = 256_000
const noStore = { 'Cache-Control': 'no-store' }
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: noStore })
const searchCache = new Map<string, { at: number; songs: SongLite[] }>()
const SEARCH_TTL_MS = 5 * 60_000

const hashArt = (value: string) => [...value].reduce((sum, character) => (sum * 31 + character.charCodeAt(0)) >>> 0, 7) % 8

// Host endpoints are only mounted on the loopback server, but a web page in the
// user's browser could still target 127.0.0.1. Requiring a loopback Host header
// defeats DNS rebinding, and Sec-Fetch-Site rejects cross-site requests.
export function isLocalRequest(request: Request): boolean {
  const host = (request.headers.get('host') ?? new URL(request.url).host).replace(/:\d+$/, '')
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(host)) return false
  const site = request.headers.get('sec-fetch-site')
  return !site || site === 'same-origin' || site === 'none'
}

async function readJson(request: Request, limit: number): Promise<unknown> {
  const declared = Number(request.headers.get('content-length') ?? 0)
  if (declared > limit) throw new Error('too large')
  const body = await request.text()
  if (body.length > limit) throw new Error('too large')
  return JSON.parse(body)
}

export async function searchCatalog(query: string): Promise<SongLite[]> {
  const term = query.trim().slice(0, 100)
  if (term.length < 2) return []
  const cached = searchCache.get(term.toLowerCase())
  if (cached && Date.now() - cached.at < SEARCH_TTL_MS) return cached.songs
  const results = await new ItunesMetadataEnricher().searchSongs(term, 20)
  const seen = new Set<string>()
  const songs = results.flatMap(metadata => {
    if (!metadata.title) return []
    const id = `remote:iTunes:${metadata.title}:${metadata.artist ?? ''}`
    if (seen.has(id)) return []
    seen.add(id)
    const song = parseSong({ ...metadata, id, art: hashArt(id) })
    return song ? [song] : []
  })
  if (searchCache.size > 100) searchCache.clear()
  searchCache.set(term.toLowerCase(), { at: Date.now(), songs })
  return songs
}

function authorize(request: Request, context: RemoteContext): Response | undefined {
  const hub = getHub()
  if (hub.isBlocked(context.source)) return json({ error: 'Too many attempts' }, 429)
  const token = new URL(request.url).searchParams.get('t') ?? request.headers.get('x-remote-token')
  if (hub.authorize(token)) return undefined
  hub.registerFailure(context.source)
  return json({ error: 'Invalid pairing code' }, 401)
}

async function handleRemoteEndpoint(route: string, request: Request, context: RemoteContext) {
  const hub = getHub()
  const denied = authorize(request, context)
  if (denied) return denied
  const url = new URL(request.url)

  if (route === 'events' && request.method === 'GET') {
    const clientId = parseClientId(url.searchParams.get('cid'))
    if (!clientId) return json({ error: 'Missing client id' }, 400)
    if (!hub.canAcceptRemote()) return json({ error: 'Too many connected devices' }, 503)
    return eventStream(request, connection => hub.addRemote({ ...connection, clientId }))
  }

  if (route === 'ping' && request.method === 'GET') return json({ ok: true, hostOnline: hub.hostOnline })

  if (route === 'command' && request.method === 'POST') {
    let payload: { cid?: unknown; command?: unknown }
    try {
      payload = (await readJson(request, 16_000)) as typeof payload
    } catch {
      return json({ error: 'Invalid request' }, 400)
    }
    const clientId = parseClientId(payload?.cid)
    const command = parseCommand(payload?.command)
    if (!clientId || !command) return json({ error: 'Invalid command' }, 400)
    return hub.sendCommand(clientId, command) ? json({ ok: true }, 202) : json({ error: 'The jukebox is offline' }, 503)
  }

  if (route === 'search' && request.method === 'GET') {
    const songs = await searchCatalog(url.searchParams.get('q') ?? '')
    return json({ songs })
  }

  if (route === 'lyrics' && request.method === 'GET') {
    const title = url.searchParams.get('title')?.trim().slice(0, 200)
    if (!title) return json({ error: 'A song title is required' }, 400)
    const album = url.searchParams.get('album')?.trim().slice(0, 200)
    try {
      const lyrics = await findLyrics({
        title,
        artist: url.searchParams.get('artist')?.trim().slice(0, 200) ?? '',
        album: album || undefined,
        duration: Number(url.searchParams.get('duration')) || undefined,
      })
      return lyrics ? json(lyrics) : json({ error: 'No lyrics found' }, 404)
    } catch (error) {
      console.error('Failed to look up lyrics for a remote', error)
      return json({ error: 'Lyrics are unavailable right now' }, 502)
    }
  }

  return json({ error: 'Not found' }, 404)
}

async function handleHostEndpoint(route: string, request: Request, context: RemoteContext) {
  const hub = getHub()
  if (!isLocalRequest(request)) return json({ error: 'Forbidden' }, 403)

  if (route === 'host/events' && request.method === 'GET') {
    return eventStream(request, connection => hub.addHost(connection))
  }

  if (route === 'host/state' && request.method === 'PUT') {
    try {
      const state = (await readJson(request, MAX_STATE_BYTES)) as RemoteState
      if (!state || (state.mode !== 'jukebox' && state.mode !== 'karaoke') || !Array.isArray(state.queue)) {
        return json({ error: 'Invalid state' }, 400)
      }
      hub.setState(state)
      return json({ ok: true })
    } catch {
      return json({ error: 'Invalid state' }, 400)
    }
  }

  if (route === 'host/library' && request.method === 'PUT') {
    try {
      const songs = (await readJson(request, MAX_STATE_BYTES)) as unknown
      if (!Array.isArray(songs)) return json({ error: 'Invalid library' }, 400)
      hub.setLibrary(songs.slice(0, 500).flatMap(song => parseSong(song) ?? []))
      return json({ ok: true })
    } catch {
      return json({ error: 'Invalid library' }, 400)
    }
  }

  if (route === 'host/pairing' && request.method === 'GET') {
    return json(await pairing(request, context))
  }

  if (route === 'host/rotate' && request.method === 'POST') {
    hub.rotate()
    return json(await pairing(request, context))
  }

  return json({ error: 'Not found' }, 404)
}

async function pairing(request: Request, context: RemoteContext): Promise<Pairing> {
  const hub = getHub()
  const base = { urls: [], remotes: hub.remoteCount }
  try {
    const requestUrl = new URL(request.url)
    const locale = normalizeLocale(hub.state?.locale)
    // The standalone Astro server is intentionally bound to loopback. Use the
    // numeric address here: `localhost` may resolve to ::1 first even though
    // The desktop app's server listens only on 127.0.0.1.
    const localPort = process.env.PORT || requestUrl.port || '4321'
    const localOrigin = `http://127.0.0.1:${localPort}`
    const port = await context.startLan?.(localOrigin)
    if (!port) return { ...base, error: 'The network listener is unavailable.' }
    return {
      ...base,
      urls: [
        {
          address: 'the-side-a.local',
          name: 'Bonjour · recommended for iPhone',
          kind: 'bonjour',
          url: `http://the-side-a.local:${port}/remote?${new URLSearchParams({ t: hub.token, lang: locale })}`,
        },
        ...lanAddresses().map(({ address, name }) => ({
          address,
          name,
          kind: 'address' as const,
          url: `http://${address}:${port}/remote?${new URLSearchParams({ t: hub.token, lang: locale })}`,
        })),
      ],
    }
  } catch (error) {
    console.error('Remote control listener failed', error)
    return { ...base, error: 'Could not open a port for the remote control.' }
  }
}

export async function handleRemote(request: Request, context: RemoteContext): Promise<Response> {
  const { pathname } = new URL(request.url)
  const route = pathname.replace(/^\/api\/remote\/?/, '')
  try {
    if (route.startsWith('host/')) return context.lan ? json({ error: 'Not found' }, 404) : await handleHostEndpoint(route, request, context)
    return await handleRemoteEndpoint(route, request, context)
  } catch (error) {
    console.error('Remote control request failed', error)
    return json({ error: 'Internal error' }, 500)
  }
}
