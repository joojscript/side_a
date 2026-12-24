import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import Bonjour from 'bonjour-service'
import type { Service } from 'bonjour-service'
import { handleRemote } from './api'

// The jukebox server itself stays on loopback. Phones talk to this separate,
// deliberately tiny listener, which serves only the remote page, its assets and
// the pairing-protected remote API. Everything else (including the audio and
// stream endpoints that spawn yt-dlp) is simply not reachable from the network.

const FIRST_PORT = Number(process.env.SIDE_A_REMOTE_PORT) || 4322
const PORT_ATTEMPTS = 10
const MAX_BODY_BYTES = 16_000

type LanState = {
  server?: Server
  port?: number
  starting?: Promise<number>
  localOrigin: string
  bonjour?: InstanceType<typeof Bonjour>
  service?: Service
  bonjourError?: string
}
const scope = globalThis as unknown as { __sideARemoteLan?: LanState }
const state = (scope.__sideARemoteLan ??= { localOrigin: 'http://127.0.0.1:4321' })

// In dev the page pulls modules from Vite's own paths; in a build only
// fingerprinted assets under /_astro are needed.
const pagePath = (pathname: string) =>
  pathname === '/remote' ||
  pathname.startsWith('/_astro/') ||
  pathname === '/favicon.svg' ||
  pathname === '/favicon.ico' ||
  (import.meta.env.DEV && /^\/(@vite|@id|@fs|node_modules|src)\//.test(pathname))

async function readBody(request: IncomingMessage): Promise<Buffer | undefined> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of request) {
    size += (chunk as Buffer).length
    if (size > MAX_BODY_BYTES) return undefined
    chunks.push(chunk as Buffer)
  }
  return Buffer.concat(chunks)
}

async function send(response: Response, res: ServerResponse, abort: AbortController) {
  const headers: Record<string, string> = {}
  response.headers.forEach((value, name) => (headers[name] = value))
  headers['X-Content-Type-Options'] = 'nosniff'
  headers['Referrer-Policy'] = 'no-referrer'
  res.writeHead(response.status, headers)
  res.flushHeaders()
  res.socket?.setNoDelay(true)
  if (!response.body) return res.end()
  const reader = response.body.getReader()
  abort.signal.addEventListener('abort', () => void reader.cancel().catch(() => undefined), { once: true })
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (!res.write(value)) await new Promise(resolve => res.once('drain', resolve))
    }
  } catch {
    // The phone went away mid-stream.
  }
  res.end()
}

async function onRequest(req: IncomingMessage, res: ServerResponse) {
  const abort = new AbortController()
  res.on('close', () => abort.abort())
  try {
    const url = new URL(req.url ?? '/', 'http://phone.invalid')

    if (url.pathname === '/') {
      res.writeHead(302, { Location: '/remote' }).end()
      return
    }

    if (url.pathname.startsWith('/api/remote/')) {
      const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : await readBody(req)
      if (body === undefined && req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(413).end()
        return
      }
      const headers = new Headers()
      for (const [name, value] of Object.entries(req.headers)) {
        if (typeof value === 'string') headers.set(name, value)
      }
      const request = new Request(`http://${req.headers.host ?? 'phone.invalid'}${req.url}`, {
        method: req.method,
        headers,
        body: body && body.length ? new Uint8Array(body) : undefined,
        signal: abort.signal,
      })
      const response = await handleRemote(request, { lan: true, source: req.socket.remoteAddress ?? 'unknown' })
      await send(response, res, abort)
      return
    }

    if ((req.method === 'GET' || req.method === 'HEAD') && pagePath(url.pathname)) {
      const upstream = await fetch(new URL(url.pathname + url.search, state.localOrigin), {
        headers: { Accept: req.headers.accept ?? '*/*' },
        signal: abort.signal,
      })
      const headers = new Headers()
      for (const name of ['content-type', 'cache-control', 'etag']) {
        const value = upstream.headers.get(name)
        if (value) headers.set(name, value)
      }
      if (url.pathname === '/remote') headers.set('Cache-Control', 'no-store')
      await send(new Response(req.method === 'HEAD' ? null : upstream.body, { status: upstream.status, headers }), res, abort)
      return
    }

    res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found')
  } catch (error) {
    if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'text/plain' })
    res.end()
    if (!abort.signal.aborted) console.error('Remote control listener error', error)
  }
}

function publishBonjour(port: number) {
  if (state.service || state.bonjourError) return
  try {
    const bonjour = new Bonjour(undefined, (error: Error) => {
      state.bonjourError = error.message
      console.warn('Remote control Bonjour advertisement failed', error.message)
    })
    const service = bonjour.publish({
      name: 'The Side A Remote',
      type: 'http',
      protocol: 'tcp',
      host: 'the-side-a.local',
      port,
      txt: { path: '/remote' },
      probe: true,
    })
    service.on('error', (error: Error) => {
      state.bonjourError = error.message
      console.warn('Remote control Bonjour service failed', error.message)
    })
    state.bonjour = bonjour
    state.service = service
  } catch (error) {
    state.bonjourError = error instanceof Error ? error.message : String(error)
    console.warn('Remote control Bonjour advertisement failed', state.bonjourError)
  }
}

function listen(port: number): Promise<Server> {
  return new Promise((resolve, reject) => {
    const server = createServer((req, res) => void onRequest(req, res))
    server.once('error', reject)
    // SSE streams stay open indefinitely; only the header phase needs a limit.
    server.requestTimeout = 0
    server.headersTimeout = 15_000
    server.listen(port, '0.0.0.0', () => {
      server.off('error', reject)
      resolve(server)
    })
  })
}

/** Starts the phone-facing listener once and returns the port it is on. */
export function ensureLanServer(localOrigin: string): Promise<number> {
  state.localOrigin = localOrigin
  if (state.port) return Promise.resolve(state.port)
  state.starting ??= (async () => {
    for (let attempt = 0; attempt < PORT_ATTEMPTS; attempt += 1) {
      const port = FIRST_PORT + attempt
      try {
        state.server = await listen(port)
        state.port = port
        publishBonjour(port)
        return port
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw error
      }
    }
    throw new Error(`No free port between ${FIRST_PORT} and ${FIRST_PORT + PORT_ATTEMPTS - 1}`)
  })().finally(() => {
    state.starting = undefined
  })
  return state.starting
}
