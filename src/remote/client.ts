import { art } from '../jukebox/sleeve'
import type { RemoteCommand, RemoteEvent, RemoteState, SongLite } from './protocol'

// The phone-side remote. All server data is rendered through DOM APIs
// (textContent / attributes), never HTML strings, because song titles come from
// third-party catalogs and from other phones.

type Tab = 'playing' | 'songs' | 'queue'
type Connection = 'connecting' | 'online' | 'reconnecting'
type Child = Node | string | false | null | undefined

const icons = {
  previous: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 5h2v14H6zM20 5v14L9.5 12z" fill="currentColor"/></svg>',
  next: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16 5h2v14h-2zM4 5v14l10.5-7z" fill="currentColor"/></svg>',
  play: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 4.5v15l12-7.5z" fill="currentColor"/></svg>',
  pause: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 4.5h4v15H6zM14 4.5h4v15h-4z" fill="currentColor"/></svg>',
  search: '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/></svg>',
  plus: '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
  close: '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="m6 6 12 12M18 6 6 18"/></svg>',
  playing: '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2"/></svg>',
  songs: '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V5l11-3v13M9 18c0 3-6 4-6 1s6-4 6-1Zm11-3c0 3-6 4-6 1s6-4 6-1Z"/></svg>',
  queue: '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h14M3 12h14M3 18h10m4-3 4 3-4 3z"/></svg>',
}

const nodes = (items: Child[]) => items.filter((item): item is Node | string => Boolean(item))

const clock = (seconds: number) => {
  const whole = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0))
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`
}

function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...children: Child[]) {
  const element = document.createElement(tag)
  for (const [name, value] of Object.entries(props)) {
    if (value === undefined || value === false || value === null) continue
    if (name === 'class') element.className = String(value)
    else if (name.startsWith('on') && typeof value === 'function') element.addEventListener(name.slice(2), value as EventListener)
    else if (name === 'html') element.innerHTML = String(value)
    else element.setAttribute(name, value === true ? '' : String(value))
  }
  for (const child of children) if (child) element.append(child)
  return element
}

const persistentStorage = {
  get(key: string) {
    try { return localStorage.getItem(key) } catch { return null }
  },
  set(key: string, value: string) {
    try { localStorage.setItem(key, value) } catch { /* Safari private/restricted storage */ }
  },
}

const session = {
  get(key: string) {
    try { return sessionStorage.getItem(key) } catch { return null }
  },
  set(key: string, value: string) {
    try { sessionStorage.setItem(key, value) } catch { /* Safari private/restricted storage */ }
  },
}

const randomId = () => {
  const bytes = new Uint8Array(12)
  // getRandomValues is normally available even on an HTTP LAN origin, but
  // older/restricted WebKit contexts can omit it. The id identifies a tab for
  // voting and is not a secret, so a Math.random fallback is sufficient.
  const webCrypto = (globalThis as typeof globalThis & { crypto?: Crypto }).crypto
  if (typeof webCrypto?.getRandomValues === 'function') webCrypto.getRandomValues(bytes)
  else for (let index = 0; index < bytes.length; index += 1) bytes[index] = Math.floor(Math.random() * 256)
  return Array.from(bytes, byte => byte.toString(36).padStart(2, '0')).join('')
}

export function start() {
  const app = document.getElementById('app')!
  const params = new URLSearchParams(location.search)
  const token = params.get('t') ?? persistentStorage.get('sidea.token') ?? ''
  if (params.get('t')) persistentStorage.set('sidea.token', token)
  const clientId = persistentStorage.get('sidea.cid') ?? randomId()
  persistentStorage.set('sidea.cid', clientId)

  let state: RemoteState | undefined
  let stateReceivedAt = 0
  let library: SongLite[] = []
  let hostOnline = false
  let connection: Connection = 'connecting'
  let tab: Tab = (['playing', 'songs', 'queue'] as Tab[]).find(name => name === session.get('sidea.tab')) ?? 'playing'
  let query = ''
  let online: SongLite[] | undefined
  let onlineLoading = false
  let onlineFailed = false
  let expanded: string | undefined
  let myVote = 0
  let votePlayId = -1
  let confirmReveal = false
  let source: EventSource | undefined
  let searchTimer: ReturnType<typeof setTimeout> | undefined
  let searchAbort: AbortController | undefined
  let toastTimer: ReturnType<typeof setTimeout> | undefined
  const justQueued = new Set<string>()

  const gate = (title: string, message: string) => {
    source?.close()
    app.replaceChildren(h('main', { class: 'gate' },
      h('div', { class: 'gate-brand', html: art({ art: 4 }) }),
      h('h1', {}, title),
      h('p', {}, message)))
  }

  if (!token) {
    gate('Scan the code on the jukebox', 'Open the Remote Control screen on the jukebox (press 4) and point your phone camera at the QR code.')
    return
  }

  const api = (path: string, extra: Record<string, string> = {}) =>
    `/api/remote/${path}?${new URLSearchParams({ t: token, ...extra })}`

  // ---------- layout -------------------------------------------------------
  const statusLamp = h('i', { class: 'lamp', 'aria-hidden': 'true' })
  const statusText = h('span')
  const modeChip = h('span', { class: 'chip' })
  const nowPanel = h('section', { id: 'panel-playing', class: 'panel', role: 'tabpanel', 'aria-label': 'Now playing' })
  const songsPanel = h('section', { id: 'panel-songs', class: 'panel', role: 'tabpanel', 'aria-label': 'Songs' })
  const queuePanel = h('section', { id: 'panel-queue', class: 'panel', role: 'tabpanel', 'aria-label': 'Queue' })
  const toastBox = h('div', { class: 'toast', role: 'status', 'aria-live': 'polite' })
  const tabButtons = new Map<Tab, HTMLButtonElement>()
  const queueBadge = h('b', { class: 'badge' })

  const tabNav = h('nav', { class: 'tabs', role: 'tablist', 'aria-label': 'Remote sections' })
  const addTab = (name: Tab, label: string, icon: string) => {
    const button = h('button', { type: 'button', role: 'tab', 'aria-controls': `panel-${name}`, onclick: () => setTab(name) },
      h('span', { class: 'tab-icon', html: icon }), h('span', {}, label), name === 'queue' ? queueBadge : null)
    tabButtons.set(name, button)
    tabNav.append(button)
  }
  addTab('playing', 'Playing', icons.playing)
  addTab('songs', 'Songs', icons.songs)
  addTab('queue', 'Queue', icons.queue)

  app.replaceChildren(
    h('header', { class: 'top' },
      h('div', { class: 'brand' }, h('strong', {}, 'THE SIDE A'), h('small', {}, 'REMOTE')),
      h('div', { class: 'top-end' }, modeChip, h('span', { class: 'status' }, statusLamp, statusText))),
    h('main', {}, nowPanel, songsPanel, queuePanel),
    tabNav,
    toastBox,
  )

  function setTab(next: Tab) {
    tab = next
    session.set('sidea.tab', next)
    for (const [name, button] of tabButtons) {
      button.setAttribute('aria-selected', String(name === next))
      button.tabIndex = name === next ? 0 : -1
    }
    nowPanel.hidden = next !== 'playing'
    songsPanel.hidden = next !== 'songs'
    queuePanel.hidden = next !== 'queue'
    window.scrollTo({ top: 0 })
  }

  function toast(message: string) {
    toastBox.textContent = message
    toastBox.classList.add('is-visible')
    clearTimeout(toastTimer)
    toastTimer = setTimeout(() => toastBox.classList.remove('is-visible'), 2200)
  }

  // ---------- commands -----------------------------------------------------
  async function send(command: RemoteCommand, confirmation?: string) {
    navigator.vibrate?.(12)
    try {
      const response = await fetch(api('command'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cid: clientId, command }),
      })
      if (response.status === 401) return gate('This code has expired', 'Scan the QR code on the jukebox again to reconnect.')
      if (response.status === 503) return toast('The jukebox is offline')
      if (!response.ok) return toast('That did not work. Try again.')
      if (confirmation) toast(confirmation)
    } catch {
      toast('Can’t reach the jukebox')
    }
  }

  // ---------- shared pieces ------------------------------------------------
  function sleeve(song: SongLite, className = '') {
    const frame = h('span', { class: `sleeve-frame ${className}`, html: art(song) })
    if (song.artworkUrl) {
      const image = h('img', { alt: '', loading: 'lazy', referrerpolicy: 'no-referrer', src: song.artworkUrl })
      image.addEventListener('load', () => image.classList.add('is-loaded'))
      frame.append(image)
    }
    return frame
  }

  const iconButton = (label: string, icon: string, onclick: () => void, className = '') =>
    h('button', { type: 'button', class: `icon-button ${className}`, 'aria-label': label, onclick, html: icon })

  // ---------- now playing --------------------------------------------------
  let nowSignature = ''
  const elapsedLabel = h('span', { class: 'np-elapsed' }, '0:00')
  const durationLabel = h('span', { class: 'np-duration' }, '0:00')
  const barFill = h('i')

  function renderNow() {
    const now = state?.now
    const karaoke = state?.mode === 'karaoke'
    const signature = JSON.stringify([now && { ...now, elapsed: 0 }, karaoke, state?.judging, state?.result, myVote, confirmReveal, hostOnline, state?.queue.length])
    if (signature === nowSignature) return
    nowSignature = signature

    const loading = now?.state === 'loading'
    const playing = now?.state === 'playing'
    const label = !now ? 'Ready' : loading ? 'Loading…' : playing ? 'Playing' : now.state === 'paused' ? 'Paused' : 'Stopped'

    const card = h('div', { class: `np ${now ? '' : 'is-idle'}` },
      now ? sleeve(now.song, 'np-art') : h('span', { class: 'sleeve-frame np-art is-empty', html: art({ art: 1 }) }),
      h('div', { class: 'np-text' },
        h('span', { class: `np-state ${playing ? 'is-live' : ''}` }, loading ? h('span', { class: 'spinner', 'aria-hidden': 'true' }) : h('i', { 'aria-hidden': 'true' }), label),
        h('h1', {}, now?.song.title ?? (karaoke ? 'Nobody’s singing' : 'Nothing playing')),
        h('p', {}, now ? [now.song.artist, now.song.album].filter(Boolean).join(' · ') : 'Add a song and press play.')))

    const progress = h('div', { class: `np-progress ${loading ? 'is-loading' : ''}` },
      h('div', { class: 'bar', 'aria-hidden': 'true' }, barFill),
      h('div', { class: 'times' }, elapsedLabel, durationLabel))

    const transport = h('div', { class: 'transport' },
      iconButton('Previous song', icons.previous, () => void send({ type: 'previous' }), 'is-side'),
      h('button', {
        type: 'button', class: 'play-button', 'aria-label': playing ? 'Pause' : 'Play',
        onclick: () => void send({ type: 'toggle' }), html: loading ? '<span class="spinner is-large"></span>' : playing ? icons.pause : icons.play,
      }),
      iconButton('Next song', icons.next, () => void send({ type: 'next' }), 'is-side'))

    const children: Child[] = [card, progress, transport]
    if (!hostOnline) children.unshift(h('p', { class: 'notice' }, 'The jukebox is offline. Reconnecting…'))
    if (karaoke && now) children.push(judgePanel())
    else if (karaoke && state?.result) children.push(resultPanel(state.result))
    nowPanel.replaceChildren(...nodes(children))
    tickProgress()
  }

  function judgePanel() {
    const judging = state?.judging
    const pads = Array.from({ length: 10 }, (_, index) => {
      const points = index + 1
      return h('button', {
        type: 'button', class: `pad ${myVote === points ? 'is-picked' : ''}`, 'aria-pressed': String(myVote === points), 'aria-label': `${points} out of 10`,
        onclick: () => {
          myVote = points
          votePlayId = state?.now?.playId ?? -1
          nowSignature = ''
          renderNow()
          void send({ type: 'judge', points }, `You gave ${points} / 10`)
        },
      }, String(points))
    })
    const summary = judging?.votes
      ? `${judging.votes} judge${judging.votes === 1 ? '' : 's'} · average ${judging.average.toFixed(1)}`
      : 'No scores yet — be the first judge'
    return h('section', { class: 'judge', 'aria-label': 'Judge the singer' },
      h('div', { class: 'section-head' }, h('h2', {}, 'Judge the singer'), h('small', {}, summary)),
      h('div', { class: 'pads' }, ...pads),
      h('p', { class: 'hint' }, myVote ? 'You can change your score until the song ends.' : 'Tap a number, 1 (rough) to 10 (a star).'),
      h('button', {
        type: 'button', class: `reveal ${confirmReveal ? 'is-confirming' : ''}`,
        onclick: () => {
          if (!confirmReveal) {
            confirmReveal = true
            nowSignature = ''
            renderNow()
            setTimeout(() => { confirmReveal = false; nowSignature = ''; renderNow() }, 3000)
            return
          }
          confirmReveal = false
          void send({ type: 'reveal' }, 'Revealing the score…')
        },
      }, confirmReveal ? 'Tap again to end the song and show the score' : 'End song & reveal score'))
  }

  function resultPanel(result: NonNullable<RemoteState['result']>) {
    return h('section', { class: 'judge result', 'aria-label': 'Last performance' },
      h('div', { class: 'section-head' }, h('h2', {}, 'Last performance'), h('small', {}, result.judges ? `${result.judges} judge${result.judges === 1 ? '' : 's'}` : 'Demo score')),
      h('p', { class: 'result-score' }, String(result.points), h('small', {}, ' / 100')),
      h('p', { class: 'hint' }, result.title))
  }

  function tickProgress() {
    const now = state?.now
    if (!now) {
      elapsedLabel.textContent = '0:00'
      durationLabel.textContent = '0:00'
      barFill.style.width = '0%'
      return
    }
    // The jukebox only reports changes; between them the clock runs locally.
    const drift = now.state === 'playing' ? (Date.now() - stateReceivedAt) / 1000 : 0
    const elapsed = Math.min(now.duration || Infinity, now.elapsed + drift)
    elapsedLabel.textContent = clock(elapsed)
    durationLabel.textContent = clock(now.duration)
    barFill.style.width = `${now.duration ? Math.min(100, (elapsed / now.duration) * 100) : 0}%`
  }
  setInterval(tickProgress, 500)

  // ---------- song lists ---------------------------------------------------
  function songRow(song: SongLite, options: { actions: 'add' | 'queue' | 'history'; position?: number; index?: number }) {
    const open = expanded === `${options.actions}:${options.index ?? ''}:${song.id}`
    const rowKey = `${options.actions}:${options.index ?? ''}:${song.id}`
    const queued = justQueued.has(song.id)
    const fromQueue = options.actions === 'queue'
    const body = h('button', {
      type: 'button', class: 'row-main', 'aria-expanded': String(open),
      onclick: () => {
        expanded = open ? undefined : rowKey
        renderAllLists()
      },
    },
      options.position !== undefined ? h('span', { class: 'row-position' }, String(options.position).padStart(2, '0')) : null,
      sleeve(song, 'row-art'),
      h('span', { class: 'row-text' }, h('strong', {}, song.title), h('small', {}, [song.artist, song.album].filter(Boolean).join(' · '))),
      song.duration ? h('time', {}, clock(song.duration)) : null)

    const end = fromQueue
      ? iconButton(`Remove ${song.title} from the queue`, icons.close, () => void send({ type: 'remove', index: options.index!, id: song.id }, 'Removed from queue'), 'is-remove')
      : iconButton(`Add ${song.title} to the queue`, queued ? '<span class="check">✓</span>' : icons.plus, () => {
        justQueued.add(song.id)
        setTimeout(() => { justQueued.delete(song.id); renderAllLists() }, 1800)
        renderAllLists()
        void send({ type: 'enqueue', song }, `Added “${song.title}”`)
      }, `is-add ${queued ? 'is-done' : ''}`)

    const tray = open ? h('div', { class: 'tray' },
      h('button', {
        type: 'button', onclick: () => {
          expanded = undefined
          if (fromQueue) void send({ type: 'remove', index: options.index!, id: song.id })
          void send({ type: 'playNow', song }, 'Starting now')
          renderAllLists()
        },
      }, 'Play now'),
      fromQueue ? null : h('button', { type: 'button', onclick: () => { expanded = undefined; void send({ type: 'playNext', song }, 'Playing next'); renderAllLists() } }, 'Play next'),
      fromQueue ? null : h('button', { type: 'button', onclick: () => { expanded = undefined; void send({ type: 'enqueue', song }, `Added “${song.title}”`); renderAllLists() } }, 'Add to queue')) : null

    return h('li', { class: `row ${open ? 'is-open' : ''}` }, h('div', { class: 'row-line' }, body, end), tray)
  }

  const words = (value: string) => value.toLowerCase().split(/\s+/).filter(Boolean)
  const matches = (song: SongLite, terms: string[]) => {
    const haystack = `${song.title} ${song.artist} ${song.album ?? ''}`.toLowerCase()
    return terms.every(term => haystack.includes(term))
  }

  const searchInput = h('input', {
    type: 'search', name: 'q', placeholder: 'Search songs or artists', autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off',
    spellcheck: 'false', enterkeyhint: 'search', inputmode: 'search', 'aria-label': 'Search songs or artists',
  })
  const clearButton = iconButton('Clear search', icons.close, () => { searchInput.value = ''; onQuery(''); searchInput.focus() }, 'is-clear')
  clearButton.hidden = true
  const resultsBox = h('div', { class: 'results' })
  const searchForm = h('form', { class: 'search', role: 'search', onsubmit: (event: Event) => { event.preventDefault(); searchInput.blur(); runOnlineSearch(true) } },
    h('span', { class: 'search-icon', html: icons.search }), searchInput, clearButton)
  songsPanel.append(searchForm, resultsBox)
  searchInput.addEventListener('input', () => onQuery(searchInput.value))

  function onQuery(value: string) {
    query = value
    clearButton.hidden = !value
    clearTimeout(searchTimer)
    searchAbort?.abort()
    online = undefined
    onlineFailed = false
    onlineLoading = false
    if (query.trim().length >= 2) {
      onlineLoading = true
      searchTimer = setTimeout(() => runOnlineSearch(false), 350)
    }
    renderSongs()
  }

  async function runOnlineSearch(immediate: boolean) {
    const term = query.trim()
    if (term.length < 2) return
    clearTimeout(searchTimer)
    searchAbort?.abort()
    const controller = new AbortController()
    searchAbort = controller
    onlineLoading = true
    onlineFailed = false
    if (immediate) renderSongs()
    try {
      const response = await fetch(api('search', { q: term }), { signal: controller.signal })
      if (response.status === 401) return gate('This code has expired', 'Scan the QR code on the jukebox again to reconnect.')
      if (!response.ok) throw new Error(String(response.status))
      const data = (await response.json()) as { songs: SongLite[] }
      online = data.songs
    } catch (error) {
      if ((error as Error).name === 'AbortError') return
      onlineFailed = true
    }
    if (searchAbort === controller) {
      onlineLoading = false
      renderSongs()
    }
  }

  function group(title: string, count: number | undefined, ...children: Child[]) {
    return h('section', { class: 'group' },
      h('div', { class: 'section-head' }, h('h2', {}, title), count === undefined ? null : h('small', {}, String(count))),
      ...children)
  }

  const libraryList = () => {
    const terms = words(query)
    return terms.length ? library.filter(song => matches(song, terms)) : library
  }

  function renderSongs() {
    const terms = words(query)
    const local = libraryList()
    const libraryIds = new Set(local.map(song => `${song.title}|${song.artist}`.toLowerCase()))
    const onlineOnly = (online ?? []).filter(song => !libraryIds.has(`${song.title}|${song.artist}`.toLowerCase()))
    const children: Child[] = []

    if (!terms.length && !library.length) {
      children.push(h('div', { class: 'empty' }, h('strong', {}, 'The library is empty'), h('p', {}, 'Type a song or artist above to search the online catalog.')))
    } else {
      children.push(group(terms.length ? 'In the library' : 'Library', local.length,
        local.length ? h('ul', { class: 'list' }, ...local.slice(0, 80).map(song => songRow(song, { actions: 'add' }))) : h('p', { class: 'muted' }, 'Nothing in the library matches.')))
    }
    if (terms.length && query.trim().length >= 2) {
      children.push(group('Online catalog', online ? onlineOnly.length : undefined,
        onlineLoading ? h('p', { class: 'muted' }, h('span', { class: 'spinner', 'aria-hidden': 'true' }), ' Searching…')
          : onlineFailed ? h('p', { class: 'muted' }, 'The catalog could not be reached. Press search to retry.')
            : onlineOnly.length ? h('ul', { class: 'list' }, ...onlineOnly.map(song => songRow(song, { actions: 'add' })))
              : h('p', { class: 'muted' }, online ? 'No other songs found.' : '')))
    } else if (terms.length) {
      children.push(h('p', { class: 'muted' }, 'Keep typing to search the online catalog.'))
    }
    resultsBox.replaceChildren(...nodes(children))
  }

  // ---------- queue --------------------------------------------------------
  function renderQueue() {
    const queue = state?.queue ?? []
    const history = state?.history ?? []
    queueBadge.textContent = String(queue.length)
    queueBadge.hidden = !queue.length
    queuePanel.replaceChildren(...nodes([
      group('Up next', queue.length,
        queue.length
          ? h('ul', { class: 'list' }, ...queue.map((song, index) => songRow(song, { actions: 'queue', position: index + 1, index })))
          : h('div', { class: 'empty' }, h('strong', {}, 'The queue is empty'), h('p', {}, 'Find a song in the Songs tab and tap + to line it up.'),
            h('button', { type: 'button', class: 'cta', onclick: () => setTab('songs') }, 'Find songs'))),
      history.length ? group('Played', history.length, h('ul', { class: 'list' }, ...history.slice(0, 12).map(song => songRow(song, { actions: 'history' })))) : null]))
  }

  const renderAllLists = () => {
    renderSongs()
    renderQueue()
  }

  // ---------- status -------------------------------------------------------
  function renderStatus() {
    const label = connection === 'connecting' ? 'Connecting' : connection === 'reconnecting' ? 'Reconnecting' : hostOnline ? 'Connected' : 'Jukebox offline'
    statusText.textContent = label
    statusLamp.className = `lamp ${connection === 'online' && hostOnline ? 'is-on' : ''}`
    document.documentElement.dataset.mode = state?.mode ?? 'jukebox'
    modeChip.textContent = state ? (state.mode === 'karaoke' ? 'KARAOKE' : 'JUKEBOX') : ''
    modeChip.hidden = !state
  }

  // ---------- connection ---------------------------------------------------
  function applyState(next: RemoteState) {
    state = next
    stateReceivedAt = Date.now()
    if (next.now && next.now.playId !== votePlayId) {
      myVote = 0
      confirmReveal = false
    }
    renderStatus()
    renderNow()
    renderQueue()
    tickProgress()
  }

  function connect() {
    source?.close()
    connection = connection === 'online' ? 'reconnecting' : 'connecting'
    renderStatus()
    const stream = new EventSource(api('events', { cid: clientId }))
    source = stream
    const parse = <T extends RemoteEvent>(event: Event) => JSON.parse((event as MessageEvent).data) as T
    stream.addEventListener('open', () => { connection = 'online'; renderStatus() })
    stream.addEventListener('status', event => {
      hostOnline = parse<Extract<RemoteEvent, { type: 'status' }>>(event).hostOnline
      nowSignature = ''
      renderStatus()
      renderNow()
    })
    stream.addEventListener('state', event => applyState(parse<Extract<RemoteEvent, { type: 'state' }>>(event).state))
    stream.addEventListener('library', event => {
      library = parse<Extract<RemoteEvent, { type: 'library' }>>(event).songs
      renderSongs()
    })
    stream.addEventListener('revoked', () => gate('This code has expired', 'The jukebox created a new pairing code. Scan the QR code again to reconnect.'))
    stream.addEventListener('error', async () => {
      if (source !== stream) return
      connection = 'reconnecting'
      renderStatus()
      if (stream.readyState !== EventSource.CLOSED) return
      // The browser gave up: find out whether the code is still valid.
      try {
        const response = await fetch(api('ping'))
        if (response.status === 401) return gate('This code has expired', 'Scan the QR code on the jukebox again to reconnect.')
      } catch { /* still offline */ }
      setTimeout(() => { if (source === stream) connect() }, 3000)
    })
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && source?.readyState !== EventSource.OPEN) connect()
  })

  setTab(tab)
  renderStatus()
  renderNow()
  renderSongs()
  renderQueue()
  connect()
}
