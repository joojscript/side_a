import { randomBytes, timingSafeEqual } from 'node:crypto'
import type { HostEvent, RemoteCommand, RemoteEvent, RemoteState, SongLite } from './protocol'

// The jukebox state lives in the Electron window, so the server only relays:
// the window pushes snapshots in, phones read them out, and phone commands are
// forwarded to the window. Nothing here is persisted.

type Send = (event: string, data: unknown) => void
type Connection = { send: Send; close: () => void; clientId?: string }

const MAX_REMOTE_STREAMS = 24
const FAILURE_WINDOW_MS = 60_000
const MAX_FAILURES = 30

const makeToken = () => randomBytes(10).toString('base64url')

export class RemoteHub {
  token = makeToken()
  state?: RemoteState
  library: SongLite[] = []
  private hosts: Connection[] = []
  private remotes = new Set<Connection>()
  private failures = new Map<string, { count: number; resetAt: number }>()

  authorize(candidate: string | null | undefined): boolean {
    if (!candidate) return false
    const a = Buffer.from(candidate)
    const b = Buffer.from(this.token)
    return a.length === b.length && timingSafeEqual(a, b)
  }

  /** Counts a bad token against `source`; returns true once it should be blocked. */
  registerFailure(source: string, now = Date.now()): boolean {
    const entry = this.failures.get(source)
    if (!entry || entry.resetAt <= now) {
      this.failures.set(source, { count: 1, resetAt: now + FAILURE_WINDOW_MS })
      return false
    }
    entry.count += 1
    return entry.count > MAX_FAILURES
  }

  isBlocked(source: string, now = Date.now()): boolean {
    const entry = this.failures.get(source)
    return Boolean(entry && entry.resetAt > now && entry.count > MAX_FAILURES)
  }

  get hostOnline() {
    return this.hosts.length > 0
  }

  /** Number of distinct phones with an open stream. */
  get remoteCount() {
    return new Set([...this.remotes].map(connection => connection.clientId)).size
  }

  canAcceptRemote() {
    return this.remotes.size < MAX_REMOTE_STREAMS
  }

  addRemote(connection: Connection) {
    this.remotes.add(connection)
    connection.send('status', { type: 'status', hostOnline: this.hostOnline } satisfies RemoteEvent)
    if (this.state) connection.send('state', { type: 'state', state: this.state } satisfies RemoteEvent)
    connection.send('library', { type: 'library', songs: this.library } satisfies RemoteEvent)
    this.notifyHosts()
    return () => {
      this.remotes.delete(connection)
      this.notifyHosts()
    }
  }

  addHost(connection: Connection) {
    this.hosts.push(connection)
    connection.send('remotes', { type: 'remotes', count: this.remoteCount } satisfies HostEvent)
    this.broadcastRemotes('status', { type: 'status', hostOnline: true } satisfies RemoteEvent)
    return () => {
      this.hosts = this.hosts.filter(host => host !== connection)
      if (!this.hostOnline) this.broadcastRemotes('status', { type: 'status', hostOnline: false } satisfies RemoteEvent)
    }
  }

  /** Commands go to the most recently opened jukebox window only. */
  sendCommand(clientId: string, command: RemoteCommand): boolean {
    const host = this.hosts.at(-1)
    if (!host) return false
    host.send('command', { type: 'command', clientId, command } satisfies HostEvent)
    return true
  }

  setState(state: RemoteState) {
    this.state = state
    this.broadcastRemotes('state', { type: 'state', state } satisfies RemoteEvent)
  }

  setLibrary(songs: SongLite[]) {
    this.library = songs
    this.broadcastRemotes('library', { type: 'library', songs } satisfies RemoteEvent)
  }

  /** Issues a new pairing code and disconnects every phone using the old one. */
  rotate() {
    this.token = makeToken()
    for (const remote of [...this.remotes]) {
      remote.send('revoked', {})
      remote.close()
    }
    this.remotes.clear()
    this.notifyHosts()
    return this.token
  }

  private notifyHosts() {
    const message = { type: 'remotes', count: this.remoteCount } satisfies HostEvent
    this.hosts.forEach(host => host.send('remotes', message))
  }

  private broadcastRemotes(event: string, data: unknown) {
    this.remotes.forEach(remote => remote.send(event, data))
  }
}

const key = '__sideARemoteHub'
// Vite may evaluate this module more than once in dev; keep a single hub.
export const getHub = (): RemoteHub => {
  const scope = globalThis as unknown as Record<string, RemoteHub | undefined>
  return (scope[key] ??= new RemoteHub())
}

/**
 * Wraps a Server-Sent Events response. `open` receives a `send` function and
 * returns a cleanup callback that runs exactly once when the client goes away.
 */
export function eventStream(
  request: Request,
  open: (connection: { send: Send; close: () => void }) => (() => void) | void,
): Response {
  const encoder = new TextEncoder()
  let finish: (() => void) | undefined
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false
      let cleanup: (() => void) | void
      const write = (chunk: string) => {
        try {
          controller.enqueue(encoder.encode(chunk))
        } catch {
          finish?.()
        }
      }
      const ping = setInterval(() => write(': ping\n\n'), 15_000)
      finish = () => {
        if (closed) return
        closed = true
        clearInterval(ping)
        cleanup?.()
        try {
          controller.close()
        } catch {
          // Already closed by the client.
        }
      }
      write('retry: 2000\n\n')
      cleanup = open({
        send: (event, data) => write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`),
        close: () => finish?.(),
      })
      if (closed) cleanup?.()
      request.signal.addEventListener('abort', () => finish?.(), { once: true })
    },
    cancel() {
      finish?.()
    },
  })
  return new Response(body, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    },
  })
}
