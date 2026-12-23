import type { HostEvent, Pairing, RemoteCommand, RemoteState, SongLite } from './protocol'

// Browser side of the relay, running inside the jukebox window. It publishes
// snapshots of the player and receives the commands phones send.

export type HostBridge = {
  state(): RemoteState
  library(): SongLite[]
  command(clientId: string, command: RemoteCommand): void
  remotes(count: number): void
}

const endpoint = (path: string) => `/api/remote/host/${path}`

export function startRemoteHost(bridge: HostBridge) {
  let lastState = ''
  let lastLibrary = ''
  let stateTimer: ReturnType<typeof setTimeout> | undefined
  let libraryTimer: ReturnType<typeof setTimeout> | undefined
  // Updates are sent one at a time so a slow request can never overwrite a
  // newer snapshot that was sent after it.
  let chain: Promise<unknown> = Promise.resolve()

  const put = (path: string, body: unknown) => {
    chain = chain
      .then(() => fetch(endpoint(path), { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), cache: 'no-store' }))
      .catch(() => undefined)
  }

  const flushState = (force: boolean) => {
    const state = bridge.state()
    // Elapsed time and the timestamp change constantly; phones extrapolate
    // them, so only a real change in what is playing is worth sending.
    const signature = JSON.stringify({ ...state, at: 0, now: state.now && { ...state.now, elapsed: 0 } })
    if (!force && signature === lastState) return
    lastState = signature
    put('state', state)
  }

  const flushLibrary = (force: boolean) => {
    const songs = bridge.library()
    const signature = JSON.stringify(songs)
    if (!force && signature === lastLibrary) return
    lastLibrary = signature
    put('library', songs)
  }

  const pushState = (force = false) => {
    clearTimeout(stateTimer)
    stateTimer = setTimeout(() => flushState(force), 40)
  }
  const pushLibrary = (force = false) => {
    clearTimeout(libraryTimer)
    libraryTimer = setTimeout(() => flushLibrary(force), 250)
  }

  const source = new EventSource(endpoint('events'))
  // EventSource reconnects on its own; a new relay process knows nothing yet.
  source.addEventListener('open', () => {
    flushState(true)
    flushLibrary(true)
  })
  source.addEventListener('command', event => {
    const message = JSON.parse((event as MessageEvent).data) as Extract<HostEvent, { type: 'command' }>
    bridge.command(message.clientId, message.command)
  })
  source.addEventListener('remotes', event => {
    const message = JSON.parse((event as MessageEvent).data) as Extract<HostEvent, { type: 'remotes' }>
    bridge.remotes(message.count)
  })

  const pairing = async (rotate = false): Promise<Pairing> => {
    try {
      const response = await fetch(endpoint(rotate ? 'rotate' : 'pairing'), { method: rotate ? 'POST' : 'GET', cache: 'no-store' })
      if (!response.ok) throw new Error(String(response.status))
      return (await response.json()) as Pairing
    } catch {
      return { urls: [], remotes: 0, error: 'The jukebox server did not answer.' }
    }
  }

  return { pushState, pushLibrary, pairing, close: () => source.close() }
}
