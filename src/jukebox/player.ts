import { art, clock, escapeHtml as esc, hints, icon, menu, number, remotePanel, songRow } from './display'
import type { Song } from '../music/domain'
import { BrowserAudioPlayer, BrowserDirectorySource, BrowserMetadataReader, ItunesMetadataEnricher } from '../music/adapters'
import { importSongs } from '../music/library'
import { MusicBrainzEnricher } from '../music/remote'
import { loadCatalog, loadLibrary } from '../music/catalog'
import { activeLyricIndex, loadLyrics, type Lyrics } from '../music/lyrics'
import { chooseKaraokeVersion, loadKaraokeState, loadKaraokeVersions, lyricsFitTrack, lyricWindowsFromSynced, type KaraokeState, type KaraokeVersion } from '../music/karaoke'
import { LocalKaraokeEngine, type AudioPipelineSnapshot, type SingerSetup } from './audio-engine'
import { groupScore, type SingerReport } from './scoring'
import { defaultConfig, type SideAConfig } from './config'
import { actionWord, keyActions, keyMatches, type KeyAction } from './keybindings'
import { startRemoteHost } from '../remote/host'
import { safeArtworkUrl, type Pairing, type RemoteCommand, type RemoteState, type SongLite } from '../remote/protocol'
import { groupedLibrarySongs, groupingLabel, libraryGroupings, sortLibrarySongs, type LibraryGrouping } from './grouping'
import { createTranslator } from '../i18n'

type View = 'library' | 'queue' | 'playing' | 'remote' | 'scores' | 'versions'
type Score = { song: Song; points: number; date: Date; judges?: number; /** Each singer's grade from the microphone, when it was listening. */ singers?: SingerReport[]; /** The microphone was listening but nobody was heard. */ listened?: boolean }
type Playback = { track: Song; elapsed: number; state: 'playing' | 'paused' | 'stopped' }
const exampleDate = (daysAgo: number) => {
  const date = new Date()
  date.setDate(date.getDate() - daysAgo)
  return date
}

export function connect(config: SideAConfig = defaultConfig) {
  const { locale, t } = createTranslator(config.locale)
  const keyWord = (action: KeyAction) => actionWord(config.keybindings, action, t)
  document.documentElement.lang = locale
  const get = (id: string) => document.getElementById(id)!
  const dateFormat = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric' })
  const decimalFormat = new Intl.NumberFormat(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 })
  const scores: Score[] = []
  const queues: [Song[], Song[]] = [[], []]
  const librarySongs: Song[] = []
  let catalogLoading = true
  // Online songs still being checked for karaoke support; the karaoke list fills in as they finish.
  let karaokePending = 0
  const localUrls = new Set<string>()
  // One <video> carries every track: karaoke videos show on the stage, and for
  // plain audio the stage stays hidden while the same element keeps playing.
  const stage = get('karaoke-stage')
  const mediaElement = document.createElement('video')
  mediaElement.playsInline = true
  stage.append(mediaElement)
  const audio = new BrowserAudioPlayer(mediaElement)
  let karaokeVideo = false
  // Whether the song's timed lyrics line up with the karaoke track now playing.
  let karaokeLyricsFit = false
  // Grades the singers from the microphone while a karaoke song plays.
  const engine = new LocalKaraokeEngine()
  let mic: AudioPipelineSnapshot | undefined
  function stopAudio() {
    audio.stop()
    engine.stop()
  }
  let importInProgress = false
  let karaoke = config.defaultMode === 'karaoke' && config.karaokeEnabled
  let view: View = 'library'
  let scope: 'global' | 'song' = 'global'
  let grouping: LibraryGrouping = 'alphabetical'
  let index = 0
  let libraryIndex = 0
  let playback: Playback | undefined
  let result: Score | undefined
  // Remote control: the phones' view of this player is built from these.
  const history: Song[] = []
  const votes = new Map<string, number>()
  let playId = 0
  let remote: ReturnType<typeof startRemoteHost> | undefined
  let pairing: Pairing | undefined
  let remotes = 0
  let networkIndex = 0
  let remoteMarkup = ''
  const queue = () => queues[karaoke ? 1 : 0]
  const library = () => sortLibrarySongs(karaoke && config.karaokeEnabled ? librarySongs.filter(song => song.karaoke) : librarySongs, grouping, locale, t)
  const selectedSong = () => library()[libraryIndex] ?? library()[0]
  const ranking = () => scores
    .filter(item => scope === 'global' || item.song === selectedSong())
    .sort((a, b) => b.points - a.points || b.date.getTime() - a.date.getTime())
  const announce = (message: string, status = message) => {
    get('announcement').textContent = message
    const statusElement = get('live-status')
    if (!statusElement) return
    const statusWindow = statusElement.parentElement!
    statusElement.textContent = status.toUpperCase()
    statusWindow.classList.remove('is-overflowing')
    requestAnimationFrame(() => {
      const overflow = statusElement.scrollWidth - statusWindow.clientWidth
      if (overflow > 0) {
        statusWindow.style.setProperty('--status-overflow', `${overflow}px`)
        statusWindow.classList.add('is-overflowing')
      }
    })
  }
  const playableSongs = new Map<string, Promise<Song | undefined>>()
  // `loadingTrack` covers resolving a stream URL; `buffering` covers waiting
  // for the first audio bytes once playback has been requested.
  let loadingTrack: Song | undefined
  let buffering = false
  const isLoading = () => Boolean(loadingTrack) || buffering
  const playerState = () => isLoading() ? t('player.loading') : playback ? t(`player.${playback.state}`) : t('player.idle')

  const preloadedSongs = new Map<string, Promise<boolean>>()

  // A song that failed to preload is not retried on every redraw; playing it
  // explicitly still tries again.
  const preloadFailures = new Map<string, number>()

  function preloadAudio(song: Song, { retry = false } = {}): Promise<boolean> {
    if (song.source === 'local' && song.audioUrl) return Promise.resolve(true)
    if (song.source !== 'remote' && song.source !== 'demo') return Promise.resolve(false)
    const existing = preloadedSongs.get(song.id)
    if (existing) return existing
    if (!retry && Date.now() - (preloadFailures.get(song.id) ?? 0) < 60_000) return Promise.resolve(false)
    const request = Promise.resolve().then(() => fetch(`/api/preload?${new URLSearchParams({ title: song.title, artist: song.artist })}`, {
      cache: 'no-store',
    })).then(response => response.ok).catch(() => false)
    preloadedSongs.set(song.id, request)
    void request.then(ready => {
      if (ready) return
      preloadedSongs.delete(song.id)
      preloadFailures.set(song.id, Date.now())
    })
    return request
  }

  // Only the songs about to play are fetched, in play order, so the nearest one
  // is never stuck behind a long queue. Anything later joins as the queue moves.
  function preloadQueue() {
    queue().slice(0, config.preloadAhead).forEach(song => { if (karaoke) warmKaraoke(song); else void preloadAudio(song) })
  }

  // Karaoke tracks are prepared by the server in the background; asking again
  // just reads how far along it is.
  const karaokeRequested = new Set<string>()
  const KARAOKE_POLL_MS = 1500
  const KARAOKE_GIVE_UP_MS = 20 * 60_000
  type KaraokeMedia = { media: Song; video: boolean; /** The song's timed lyrics line up with this track. */ lyricsFit: boolean }

  /** Only starts the server preparing a queued song's karaoke track, once per song. */
  function warmKaraoke(song: Song) {
    if (karaokeRequested.has(song.id)) return
    karaokeRequested.add(song.id)
    void loadKaraokeState({ title: song.title, artist: song.artist, album: song.album, duration: song.duration }).catch(() => karaokeRequested.delete(song.id))
  }

  /**
   * Waits for the song's karaoke track and resolves to a playable copy of the
   * song pointing at it, or undefined when none can be made (or `cancelled`).
   */
  async function prepareKaraoke(song: Song, cancelled: () => boolean): Promise<KaraokeMedia | undefined> {
    const query = { title: song.title, artist: song.artist, album: song.album, duration: song.duration }
    const started = Date.now()
    let announced = ''
    for (;;) {
      let state: KaraokeState
      try { state = await loadKaraokeState(query) } catch { return undefined }
      if (cancelled()) return undefined
      if (state.status === 'ready') return { media: { ...song, audioUrl: state.track.mediaUrl }, video: state.track.kind === 'video', lyricsFit: lyricsFitTrack(state.track, song.duration) }
      if (state.status === 'unavailable' || Date.now() - started > KARAOKE_GIVE_UP_MS) return undefined
      if (announced !== state.step) {
        announced = state.step
        announce(t('status.karaokePreparing', { title: song.title, step: t(`karaoke.step.${state.step}`) }), t('status.karaokePreparingShort'))
      }
      await new Promise(resolve => setTimeout(resolve, KARAOKE_POLL_MS))
    }
  }

  async function resolveAudio(song: Song): Promise<Song | undefined> {
    if (song.audioUrl && song.source === 'local') return song
    if (song.source !== 'demo' && song.source !== 'remote') return undefined
    const existing = playableSongs.get(song.id)
    if (existing) return existing
    loadingTrack = song
    drawPlayer()
    const request = (async () => {
      const preloaded = await preloadAudio(song, { retry: true })
      if (preloaded) {
        Object.assign(song, {
          audioUrl: `/api/audio?${new URLSearchParams({ title: song.title, artist: song.artist })}`,
          metadataStatus: 'enriched' as const,
        })
        return song
      }
      const response = await fetch(`/api/stream?${new URLSearchParams({ title: song.title, artist: song.artist })}`, {
        cache: 'no-store',
      })
      if (!response.ok) return undefined
      const stream = await response.json() as { audioUrl?: string; duration?: number }
      if (!stream.audioUrl) return undefined
      Object.assign(song, {
        audioUrl: `/api/audio?${new URLSearchParams({ title: song.title, artist: song.artist })}`,
        duration: stream.duration ?? song.duration,
        metadataStatus: 'enriched' as const,
      })
      return song
    })().catch(() => undefined).finally(() => {
      if (loadingTrack === song) loadingTrack = undefined
      drawPlayer()
    })
    playableSongs.set(song.id, request)
    return request
  }

  // Picking another karaoke version of a song (for example, the original
  // arrangement instead of a piano one). The first row always means "automatic".
  type VersionsState = { song: Song; status: 'loading' | 'ready' | 'failed'; versions: KaraokeVersion[]; chosen?: string; back: View }
  let versionsState: VersionsState | undefined
  const versionRows = () => versionsState?.status === 'ready' ? versionsState.versions.length + 1 : 0
  const excludedLabel = (tag: string) => t(({
    piano: 'versions.excluded.piano', acoustic: 'versions.excluded.arrangement', instrument: 'versions.excluded.arrangement',
    orchestral: 'versions.excluded.arrangement', genre: 'versions.excluded.arrangement', acapella: 'versions.excluded.arrangement',
    key: 'versions.excluded.key', cover: 'versions.excluded.cover', tribute: 'versions.excluded.cover', live: 'versions.excluded.live',
  } as Record<string, 'versions.excluded.piano' | 'versions.excluded.arrangement' | 'versions.excluded.key' | 'versions.excluded.cover' | 'versions.excluded.live'>)[tag] ?? 'versions.excluded.other')

  function openVersions() {
    const song = view === 'playing' ? playback?.track : view === 'library' ? selectedSong() : undefined
    if (!karaoke || !song) return
    const current: VersionsState = versionsState = { song, status: 'loading', versions: [], back: view }
    const query = { title: song.title, artist: song.artist, album: song.album, duration: song.duration }
    loadKaraokeVersions(query)
      .then(found => {
        current.versions = found.versions
        current.chosen = found.chosen
        current.status = 'ready'
        if (versionsState === current && view === 'versions') index = found.chosen ? Math.max(0, found.versions.findIndex(version => version.id === found.chosen) + 1) : 0
      }, () => { current.status = 'failed' })
      .finally(() => { if (versionsState === current && view === 'versions') draw(true) })
    open('versions')
  }

  async function chooseVersion() {
    const current = versionsState
    if (!current || current.status !== 'ready') return
    const picked = index === 0 ? undefined : current.versions[index - 1]
    const song = current.song
    try {
      await chooseKaraokeVersion({ title: song.title, artist: song.artist, album: song.album, duration: song.duration }, picked?.id)
    } catch {
      announce(t('versions.failed'))
      return
    }
    current.chosen = picked?.id
    announce(t(picked ? 'versions.chosen' : 'versions.automaticChosen', { title: song.title }))
    open(current.back)
    // The song on stage is replaced by the new version, from the start.
    if (playback?.track === song) void startTrack(song, { record: false })
  }

  const singerSetups = (): SingerSetup[] => config.singers.length
    ? config.singers.map(singer => ({ name: singer.name, deviceLabel: singer.microphone, channel: singer.channel }))
    : [{ name: t('scoring.singer') }]

  /**
   * Starts listening for the song that just began. The lyric lines to grade
   * against arrive a moment later and are only used when they line up with the
   * track; otherwise singers are graded on how much of the song they sang.
   */
  function beginScoring(track: Song, lyricsFit: boolean) {
    if (!config.scoring) return
    void engine.start({
      singers: singerSetups(),
      windows: [],
      clock: () => mediaElement.currentTime,
      latencySeconds: config.scoringLatencyMs / 1000,
    })
    if (!lyricsFit) return
    loadLyrics({ title: track.title, artist: track.artist, album: track.album, duration: track.duration }).then(lyrics => {
      if (playback?.track === track) engine.setWindows(lyricWindowsFromSynced(lyrics?.synced ?? [], track.duration))
    }, () => {})
  }

  const scoringWarning = (warning: AudioPipelineSnapshot['warnings'][number]) =>
    t(warning.kind === 'no-device' ? 'scoring.noDevice' : 'scoring.noChannel', { singer: warning.singer, detail: warning.detail })

  /** The live grade strip under the screen. It is updated in place, a few times a second. */
  function drawSingers() {
    const strip = document.getElementById('singers')
    if (!strip) return
    const state = mic
    const listening = state?.state === 'listening' && karaoke
    document.getElementById('audio-panel')?.classList.toggle('is-listening', listening)
    const status = document.getElementById('audio-status')
    if (status) status.textContent = t(listening ? 'player.localMicListening' : 'player.localMicIdle')
    const show = karaoke && config.scoring && Boolean(playback) && !result && state !== undefined && state.state !== 'idle'
    strip.toggleAttribute('hidden', !show)
    if (!show || !state) return
    if (state.state === 'requesting') strip.innerHTML = `<span class="singers-note"><span class="loading-spinner is-small" aria-hidden="true"></span> ${t('scoring.requesting')}</span>`
    else if (state.state === 'error') strip.innerHTML = `<span class="singers-note is-problem">${t(state.error === 'denied' ? 'scoring.denied' : 'scoring.none')}</span>`
    else strip.innerHTML = state.singers.map(singer => `<span class="singer"><b>${esc(singer.name)}</b><span class="singer-meter" aria-hidden="true"><i style="width:${singer.score}%"></i></span><em aria-label="${esc(singer.name)}: ${singer.score}">${singer.score}</em></span>`).join('')
      + state.warnings.map(warning => `<span class="singers-note is-problem">${esc(scoringWarning(warning))}</span>`).join('')
  }
  engine.onChange(snapshot => { mic = snapshot; drawSingers() })

  // Lyrics are looked up once per song and only while the Now playing screen is
  // open. `lyricsState` is what the screen currently shows for the playing track.
  type LyricsState = { track: Song; lyrics?: Lyrics | null; failed?: boolean }
  let lyricsState: LyricsState | undefined
  let lyricsActive = -2

  function drawLyrics() {
    const box = document.getElementById('lyrics')
    const track = playback?.track
    if (!box || !track) return
    if (lyricsState?.track !== track) {
      const current: LyricsState = lyricsState = { track }
      loadLyrics({ title: track.title, artist: track.artist, album: track.album, duration: track.duration })
        .then(lyrics => { current.lyrics = lyrics }, () => { current.failed = true })
        .finally(() => { if (lyricsState === current && view === 'playing') drawLyrics() })
    }
    const { lyrics, failed } = lyricsState!
    lyricsActive = -2
    box.classList.toggle('is-synced', Boolean(lyrics?.synced))
    if (lyrics === undefined && !failed) box.innerHTML = `<p class="lyrics-note"><span class="loading-spinner is-small" aria-hidden="true"></span> ${t('lyrics.loading')}</p>`
    else if (failed) box.innerHTML = `<p class="lyrics-note">${t('lyrics.failed')}</p>`
    else if (!lyrics) box.innerHTML = `<p class="lyrics-note">${t('lyrics.none')}</p>`
    else if (lyrics.synced) box.innerHTML = lyrics.synced.map((line, i) => `<p class="lyric-line" data-line="${i}">${line.text ? esc(line.text) : '♪'}</p>`).join('')
    else if (lyrics.plain) box.innerHTML = lyrics.plain.split(/\n{2,}/).map(block => `<p class="lyric-block">${esc(block).replace(/\n/g, '<br>')}</p>`).join('')
    else box.innerHTML = `<p class="lyrics-note">${t('lyrics.instrumental')}</p>`
    updateLyricsPosition()
  }

  function updateLyricsPosition() {
    const lines = lyricsState?.track === playback?.track ? lyricsState?.lyrics?.synced : undefined
    const box = document.getElementById('lyrics')
    if (!lines || !box || !playback) return
    const active = activeLyricIndex(lines, playback.elapsed)
    if (active === lyricsActive) return
    lyricsActive = active
    box.querySelector('.is-current')?.classList.remove('is-current')
    const row = box.querySelector<HTMLElement>(`[data-line="${active}"]`)
    if (!row) return
    row.classList.add('is-current')
    // Scroll only the lyrics box, keeping the current line near its middle.
    box.scrollTo({ top: row.offsetTop - box.offsetTop - (box.clientHeight - row.offsetHeight) / 2, behavior: 'smooth' })
  }

  function updatePlayerProgress() {
    const elapsed = playback?.elapsed ?? 0
    const duration = playback?.track.duration ?? 0
    const progress = duration ? Math.min(100, (elapsed / duration) * 100) : 0
    const player = get('player')
    const elapsedElement = player.querySelector<HTMLElement>('.player-elapsed')
    const durationElement = player.querySelector<HTMLElement>('.player-duration')
    if (elapsedElement) elapsedElement.textContent = clock(elapsed)
    if (durationElement) durationElement.textContent = clock(duration)
    const progressBar = player.querySelector<HTMLElement>('.meter i')
    if (progressBar) progressBar.style.width = `${progress}%`
    const playTime = document.getElementById('play-time')
    if (playTime && playback) playTime.textContent = `${clock(elapsed)} / ${clock(duration)}`
    updateLyricsPosition()
  }

  function drawPlayer() {
    const song = playback?.track
    const elapsed = playback?.elapsed ?? 0
    const duration = song?.duration ?? 0
    const progress = duration ? elapsed / duration * 100 : 0
    get('player').innerHTML = `
      <div class="player-song"><div class="disc" aria-hidden="true"><i></i>${song?.artworkUrl ? `<img class="artwork-image" src="${esc(song.artworkUrl)}" alt="" onload="this.classList.add('is-loaded')" />` : ''}</div><div><strong>${esc(song?.title ?? t('player.ready'))}</strong><small>${esc(song?.artist ?? t('player.select'))}${song?.album ? ` · ${esc(song.album)}` : ''}${song?.year ? ` · ${song.year}` : ''}</small></div></div>
      <div class="meter ${isLoading() ? 'is-loading' : ''}" aria-hidden="true"><i style="width:${progress}%"></i></div>
      <div class="player-meta"><span><span class="player-elapsed">${clock(elapsed)}</span> / <span class="player-duration">${clock(duration)}</span></span><span class="player-state">${isLoading() ? '<span class="loading-spinner is-small" aria-hidden="true"></span>' : '<i></i>'} ${playerState()}</span></div>`
    remote?.pushState()
  }

  function updateSelection(focus = false) {
    const body = get('selection-body')
    const listbox = body.querySelector<HTMLElement>('[role="listbox"]')
    if (!listbox || (view !== 'library' && view !== 'queue')) {
      draw(focus)
      return
    }
    const previous = listbox.querySelector<HTMLElement>('[aria-selected="true"]')
    previous?.classList.remove('is-selected')
    previous?.setAttribute('aria-selected', 'false')
    const active = listbox.querySelector<HTMLElement>(`#track-${index}`)
    active?.classList.add('is-selected')
    active?.setAttribute('aria-selected', 'true')
    listbox.setAttribute('aria-activedescendant', `track-${index}`)
    if (focus) listbox.focus({ preventScroll: true })
    if (active) revealRow(listbox, active)
  }

  // Scroll only the list (never the page) so the row is fully visible, moving
  // the minimum distance in either direction.
  function revealRow(listbox: HTMLElement, row: HTMLElement) {
    const listRect = listbox.getBoundingClientRect()
    const rowRect = row.getBoundingClientRect()
    const style = getComputedStyle(listbox)
    const padTop = parseFloat(style.paddingTop) || 0
    const padBottom = parseFloat(style.paddingBottom) || 0
    if (rowRect.top < listRect.top + padTop) listbox.scrollTop += rowRect.top - listRect.top - padTop
    else if (rowRect.bottom > listRect.bottom - padBottom) listbox.scrollTop += rowRect.bottom - listRect.bottom + padBottom
  }

  function draw(focus = false) {
    const body = get('selection-body')
    const hadFocus = body.contains(document.activeElement)
    if (view !== 'remote') remoteMarkup = ''
    const list = library()
    let heading = ''
    let kicker = ''
    let count = ''

    if (view === 'library' || view === 'queue') {
      const isQueue = view === 'queue'
      const tracks = isQueue ? queue() : list
      heading = isQueue ? t('queue.title') : (karaoke ? t('library.karaokeTitle') : t('library.title'))
      kicker = isQueue ? t('queue.kicker') : (karaoke ? t('library.karaokeKicker') : t('library.kicker'))
      count = t('library.tracks', { count: String(tracks.length).padStart(2, '0') })
      const checkingKaraoke = karaoke && !isQueue && karaokePending > 0
      const emptyMessage = isQueue
        ? `<div class="empty-screen">${icon('queue')}<strong>${t('queue.emptyTitle')}</strong><span>${t('queue.emptyBody', { key: esc(keyWord('select')) })}</span></div>`
        : checkingKaraoke
          ? `<div class="empty-screen catalog-loading"><span class="loading-spinner" aria-hidden="true"></span><strong>${t('library.karaokeCheckingTitle')}</strong><span>${t('library.karaokeCheckingBody')}</span></div>`
          : karaoke
            ? `<div class="empty-screen">${icon('mic')}<strong>${t('library.karaokeEmptyTitle')}</strong><span>${t('library.karaokeEmptyBody')}</span></div>`
            : `<div class="empty-screen">${icon('record')}<strong>${t('library.emptyTitle')}</strong><span>${t('library.emptyBody')}</span></div>`
      body.innerHTML = catalogLoading && !tracks.length ? `<div class="empty-screen catalog-loading"><span class="loading-spinner" aria-hidden="true"></span><strong>${t('library.loadingTitle')}</strong><span>${t('library.loadingBody')}</span></div>` : tracks.length ? `
        <ul class="track-list" role="listbox" aria-label="${heading}" tabindex="0" aria-activedescendant="track-${index}">
        ${(isQueue ? tracks.map(song => ({ song, heading: undefined })) : groupedLibrarySongs(tracks, grouping, locale, t)).map(({ song, heading }, i) => songRow(song, i, i === index,
          isQueue ? 0 : queue().filter(item => item === song).length,
          karaoke && !isQueue ? scores.filter(item => item.song === song).sort((a, b) => b.points - a.points)[0]?.points : undefined,
          heading, t)).join('')}
        </ul>` : emptyMessage
    } else if (view === 'remote') {
      heading = t('remote.title')
      kicker = t('remote.kicker')
      count = remotes ? t('remote.connectedCount', { count: remotes }) : t('remote.waiting')
      // The QR code never changes while this screen is open, so skip identical
      // markup instead of rebuilding it on every unrelated redraw.
      const markup = remotePanel({ pairing, selected: networkIndex, remotes }, t)
      if (markup !== remoteMarkup) body.innerHTML = markup
      remoteMarkup = markup
    } else if (view === 'versions') {
      const state = versionsState
      heading = t('versions.title')
      kicker = t('versions.kicker')
      count = state?.status === 'ready' ? t('versions.count', { count: String(state.versions.length).padStart(2, '0') }) : ''
      if (!state || state.status === 'loading') body.innerHTML = `<div class="empty-screen catalog-loading"><span class="loading-spinner" aria-hidden="true"></span><strong>${t('versions.loadingTitle')}</strong><span>${t('versions.loadingBody')}</span></div>`
      else if (state.status === 'failed') body.innerHTML = `<div class="empty-screen"><strong>${t('versions.failedTitle')}</strong><span>${t('versions.failedBody')}</span></div>`
      else {
        const row = (i: number, title: string, detail: string, end: string, dim = false) => `
          <li id="track-${i}" role="option" aria-selected="${i === index}" class="track is-version ${i === index ? 'is-selected' : ''} ${dim ? 'is-dim' : ''}">
            <span class="track-index">${i === index ? '<span aria-hidden="true">▸</span>' : number(i)}</span>
            <span class="track-text"><strong>${esc(title)}</strong><small>${esc(detail)}</small></span>
            <span class="track-end">${end}</span></li>`
        body.innerHTML = `<p class="score-note">${esc(state.song.title)} · ${esc(state.song.artist)}</p>
          <ul class="track-list" role="listbox" aria-label="${heading}" tabindex="0" aria-activedescendant="track-${index}">
          ${row(0, t('versions.automatic'), t('versions.automaticBody'), state.chosen ? '' : `<small class="row-best">${t('versions.inUse')}</small>`)}
          ${state.versions.map((version, i) => row(i + 1, version.title,
            [version.channel, version.duration ? clock(version.duration) : '', version.excluded ? excludedLabel(version.excluded) : ''].filter(Boolean).join(' · '),
            version.id === state.chosen ? `<small class="row-best">${t('versions.inUse')}</small>` : '', Boolean(version.excluded))).join('')}
          </ul>`
      }
    } else if (view === 'scores') {
      const rows = ranking()
      heading = t('scores.title')
      kicker = t('scores.kicker')
      count = t('scores.count', { count: String(rows.length).padStart(2, '0') })
      body.innerHTML = `
        <div class="score-scope"><span class="${scope === 'global' ? 'active-scope' : ''}">${t('scores.all')}</span><span class="${scope === 'song' ? 'active-scope' : ''}">${t('scores.this')}</span>${scope === 'song' ? `<strong>${esc(selectedSong().title)}</strong>` : ''}</div>
        <p class="score-note">${t('scores.note')}</p>
        ${rows.length ? `<ul class="score-list" tabindex="0" role="listbox" aria-label="Ranked scores" aria-activedescendant="score-${index}">${rows.map(({ song, points, date, judges }, i) => `
          <li role="option" id="score-${i}" aria-selected="${i === index}" class="score-row ${i === index ? 'is-selected' : ''}">
          <span class="accent">${number(i)}</span><span><strong>${esc(song.title)}</strong><small>${dateFormat.format(date)}${judges ? ` · ${judges} judge${judges === 1 ? '' : 's'}` : ''}</small></span><strong>${points} <small>${t('scores.points')}</small></strong></li>`).join('')}</ul>` : `<div class="empty-screen"><strong>${t('scores.emptyTitle')}</strong><span>${t('scores.emptyBody')}</span></div>`}`
    } else {
      const track = playback?.track
      heading = result ? t('result.title') : t('player.nowPlaying')
      kicker = result ? t('player.resultKicker') : t('player.kicker')
      count = result ? t('result.score') : playerState()
      body.innerHTML = result ? `
        <div class="performance"><div class="performance-art">${icon('score')}</div><strong class="result-score">${result.points}<small> / 100</small></strong>
        <h3>${esc(result.song.title)}</h3><p>${dateFormat.format(result.date)} · ${resultBasis(result)}</p>${singerRows(result)}<p>${t('result.saved')}</p></div>` :
        `<div class="performance ${track ? 'has-song' : ''}"><div class="performance-art ${track ? 'is-cover' : ''}">${track ? `<span class="artwork-frame">${art(track)}${track.artworkUrl ? `<img class="artwork-image" src="${esc(track.artworkUrl)}" alt="" referrerpolicy="no-referrer" onload="this.classList.add('is-loaded')" />` : ''}</span>` : icon(karaoke ? 'mic' : 'record')}</div>
        <div class="performance-text"><h3>${esc(track?.title ?? t('player.readyWhen'))}</h3><p>${track ? `${esc(track.artist)}${track.album ? ` · ${esc(track.album)}` : ''}${track.year ? ` · ${track.year}` : ''}` : t('player.selectOrQueue')}</p>
        <p id="play-time">${track ? `${clock(playback!.elapsed)} / ${clock(track.duration)}` : ''}</p><p class="demo-note" id="judge-note">${judgeNote()}</p></div>
        ${track ? `<div class="lyrics" id="lyrics" tabindex="0" aria-label="${t('lyrics.heading')}"></div>` : ''}</div>`
      if (!result && track) drawLyrics()
    }

    get('selection-body').closest('.selection')!.classList.toggle('has-stage', karaokeVideo && karaoke && view === 'playing' && !result && Boolean(playback))
    get('mode').innerHTML = `<span class="lamp"></span> ${karaoke ? t('mode.karaoke') : t('mode.jukebox')}`
    get('mode').closest('.machine')!.classList.toggle('karaoke', karaoke)
    get('view-title').textContent = heading
    get('view-kicker').textContent = kicker
    get('view-count').textContent = count
    const utilityButtonsHidden = view === 'remote' || view === 'playing' || view === 'scores' || view === 'versions'
    get('import-songs').toggleAttribute('hidden', utilityButtonsHidden)
    get('fetch-songs').toggleAttribute('hidden', utilityButtonsHidden)
    get('menu-list').innerHTML = menu(karaoke, view, t, config.keybindings)
    get('hints').innerHTML = hints(karaoke, view, (pairing?.urls.length ?? 0) > 1, groupingLabel(grouping, t), t, config.keybindings)
    get('queue-count').textContent = String(queue().length).padStart(2, '0')
    preloadQueue()
    get('queue-preview').innerHTML = queue().length
      ? `<ol>${queue().slice(0, 2).map((item, i) => `<li><span class="accent">${number(i)}</span><strong>${esc(item.title)}</strong></li>`).join('')}${queue().length > 2 ? `<li>+${queue().length - 2} more</li>` : ''}</ol>`
      : `<div class="queue-empty"><strong>${t('queue.emptyPreview')}</strong><small>${t('queue.emptyPreviewBody', { item: t(karaoke ? 'queue.item.song' : 'queue.item.record'), key: esc(keyWord('select')) })}</small></div>`
    drawPlayer()
    drawSingers()
    remote?.pushLibrary()
    if (focus || hadFocus) {
      const listbox = body.querySelector<HTMLElement>('[role="listbox"]')
      listbox?.focus({ preventScroll: true })
      const active = listbox?.querySelector<HTMLElement>('[aria-selected="true"]')
      if (active && listbox) revealRow(listbox, active)
    }
  }

  function open(next: View) {
    view = next
    if (view === 'scores') scope = 'global'
    index = next === 'library' ? libraryIndex : 0
    draw(true)
    announce(get('view-title').textContent ?? '')
    if (next === 'remote') void showRemote()
  }

  async function togglePlay() {
    result = undefined
    if (playback) {
      if (playback.state === 'playing') { audio.pause(); playback.state = 'paused' }
      else { try { await audio.play(); playback.state = 'playing' } catch { announce(t('status.unablePlay')) } }
    } else {
      const queuedTrack = queue()[0]
      const track = queuedTrack ?? selectedSong()
      if (!track) return
      if (karaoke) {
        // Karaoke tracks are prepared on the server, so playback starts when they are ready.
        if (queuedTrack) queue().shift()
        if (view === 'queue') index = Math.min(index, Math.max(0, queue().length - 1))
        return startTrack(track)
      }
      announce(t('status.loadingSong', { title: track.title }), t('status.starting'))
      if (!track.audioUrl || ((track.source === 'remote' || track.source === 'demo') && !playableSongs.has(track.id))) {
        announce(t('status.preparing', { title: track.title, key: keyWord('playPause') }), t('status.preparingShort'))
        if (!playableSongs.has(track.id)) {
          void resolveAudio(track).then(readyTrack => {
            if (readyTrack) {
              draw()
              announce(t('status.readySong', { title: readyTrack.title, key: keyWord('playPause') }), t('status.readyShort'))
            } else announce(t('status.notFound', { title: track.title }), t('status.audioUnavailable'))
          })
        }
        draw()
        return
      }
      // Remove a queued track only once playback is ready to start. Stream
      // resolution may require a second keypress, so keep it queued meanwhile.
      if (queuedTrack) queue().shift()
      const playableTrack = track
      playId += 1
      votes.clear()
      playback = { track: playableTrack, elapsed: 0, state: 'playing' }
      if (view === 'queue') index = Math.min(index, Math.max(0, queue().length - 1))
      try {
        // Keep load and play in the original keypress task so browsers retain
        // the user's media gesture. Awaiting a network lookup here loses it.
        buffering = true
        drawPlayer()
        void audio.load(playableTrack)
        await audio.play()
      } catch { buffering = false; playback.state = 'stopped'; announce(t('status.startFailed', { title: track.title, key: keyWord('playPause') }), t('status.playbackFailed')) }
    }
    if (playback) announce(`${playerState()}: ${playback.track.title}`, playback.state === 'playing' ? 'Playing' : playerState())
    draw()
  }

  const resultBasis = (finished: Score) => {
    const phones = t(finished.judges === 1 ? 'result.phone' : 'result.phones')
    if (finished.singers) return finished.judges ? t('result.micAndJudges', { count: finished.judges, phones }) : t('result.mic')
    if (finished.judges) return t('result.judgedBy', { count: finished.judges, phones })
    return t(finished.listened ? 'result.noSinging' : 'result.demo')
  }

  const singerRows = (finished: Score) => finished.singers
    ? `<ul class="result-singers">${finished.singers.map(singer => `<li><strong>${esc(singer.name)}</strong><span>${singer.score}</span><small>${t('scoring.pitch')} ${singer.pitch}${singer.timing === undefined ? '' : ` · ${t('scoring.timing')} ${singer.timing}`} · ${t('scoring.lyrics')} ${singer.lyrics}</small></li>`).join('')}</ul>`
    : ''

  const demoPoints = (track: Song) => 78 + (track.art * 3 + scores.length) % 21

  const judgeNote = () => {
    const demo = t('player.demo', { microphone: karaoke ? t('player.orMicrophone') : '' })
    if (!karaoke || !playback) return demo
    if (!votes.size) return `${demo}${t('player.waitingJudges')}`
    const average = [...votes.values()].reduce((sum, points) => sum + points, 0) / votes.size
    return t('player.judgesAverage', { count: votes.size, judges: t(votes.size === 1 ? 'player.judge' : 'player.judges'), average: decimalFormat.format(average) })
  }

  function remember(track: Song) {
    if (history[0] === track) return
    history.unshift(track)
    history.length = Math.min(history.length, 20)
  }

  // Begins playing `track` right away, replacing whatever is current. Unlike the
  // Space key this does not need a second press once a stream is resolved: the
  // desktop shell allows autoplay, and phones cannot press keys here anyway.
  async function startTrack(track: Song, { record = true } = {}) {
    const previous = playback?.track
    if (record && previous && previous !== track) remember(previous)
    stopAudio()
    result = undefined
    votes.clear()
    playId += 1
    playback = { track, elapsed: 0, state: 'stopped' }
    announce(t('status.loadingSong', { title: track.title }), t('status.starting'))
    draw()
    let ready: Song | undefined
    let lyricsFit = false
    karaokeVideo = false
    karaokeLyricsFit = false
    if (karaoke) {
      loadingTrack = track
      drawPlayer()
      const prepared = await prepareKaraoke(track, () => playback?.track !== track).finally(() => {
        if (loadingTrack === track) loadingTrack = undefined
      })
      if (prepared) { ready = prepared.media; karaokeVideo = prepared.video; lyricsFit = prepared.lyricsFit; karaokeLyricsFit = prepared.lyricsFit }
    } else ready = await resolveAudio(track)
    if (playback?.track !== track) return
    if (!ready) {
      playback = undefined
      karaokeVideo = false
      announce(t(karaoke ? 'status.karaokeUnavailable' : 'status.noPlayable', { title: track.title }), t('status.playbackFailed'))
      draw()
      return
    }
    try {
      buffering = true
      drawPlayer()
      await audio.load(ready)
      await audio.play()
      if (playback?.track === track) {
        playback.state = 'playing'
        if (karaoke) beginScoring(track, lyricsFit)
      }
    } catch {
      buffering = false
      if (playback?.track === track) playback.state = 'stopped'
      announce(t('status.tryAgain', { title: track.title, key: keyWord('playPause') }), t('status.playbackFailed'))
    }
    if (playback?.track === track) announce(`${playerState()}: ${track.title}`, playback.state === 'playing' ? 'Playing' : playerState())
    draw()
  }

  function finish() {
    if (!playback) return
    const finished = playback.track
    remember(finished)
    if (karaoke) {
      // The grades must be read before the microphone is released.
      const reports = engine.listening ? engine.finish() : []
      stopAudio()
      buffering = false
      const scoresGiven = [...votes.values()]
      // With the microphone listening, the singers' own grades count; nobody singing (or no
      // microphone) leaves the phones' judges, and with nobody judging a demo score.
      const heard = reports.some(report => report.voicedSeconds >= 1)
      const auto = heard ? groupScore(reports) : undefined
      const judged = scoresGiven.length ? Math.round(scoresGiven.reduce((sum, value) => sum + value, 0) / scoresGiven.length * 10) : undefined
      const points = auto !== undefined && judged !== undefined ? Math.round((auto + judged) / 2) : auto ?? judged ?? demoPoints(finished)
      result = { song: finished, points, date: new Date(), judges: scoresGiven.length || undefined, singers: heard ? reports : undefined, listened: reports.length > 0 && !heard }
      scores.push(result)
      playback = undefined
      votes.clear()
      open('playing')
      announce(t('status.score', { kind: t(auto !== undefined || judged !== undefined ? 'status.scoreKind' : 'status.demoScoreKind'), points: result.points, title: result.song.title }))
      return
    }
    const next = queue().shift()
    if (next) void startTrack(next, { record: false })
    else playback = undefined
    if (view === 'queue') index = Math.min(index, Math.max(0, queue().length - 1))
    draw()
  }

  async function skipNext() {
    const next = queue().shift()
    if (view === 'queue') index = Math.min(index, Math.max(0, queue().length - 1))
    if (next) return startTrack(next)
    if (playback) {
      remember(playback.track)
      stopAudio()
      buffering = false
      playback = undefined
      announce(t('status.endQueue'), t('status.queueFinished'))
    }
    draw()
  }

  async function skipPrevious() {
    const current = playback?.track
    // Like any player: late into a song, "previous" restarts it instead.
    if (current && playback!.elapsed > 3) return startTrack(current, { record: false })
    const earlier = history.shift()
    if (!earlier) return current ? startTrack(current, { record: false }) : undefined
    if (current) queue().unshift(current)
    return startTrack(earlier, { record: false })
  }

  const toLite = (song: Song): SongLite => ({
    id: song.id,
    title: song.title,
    artist: song.artist,
    album: song.album,
    year: song.year,
    duration: song.duration,
    artworkUrl: safeArtworkUrl(song.artworkUrl),
    art: song.art,
  })

  // Songs sent from a phone are matched to the library first so they share its
  // resolved audio; anything else becomes a new online record.
  function songFromRemote(lite: SongLite): Song {
    const key = (value: string) => value.trim().toLowerCase()
    const known = [...librarySongs, ...queue(), ...history].find(song => song.id === lite.id ||
      (key(song.title) === key(lite.title) && key(song.artist) === key(lite.artist)))
    if (known) return known
    const song: Song = { ...lite, source: 'remote', karaoke: true, metadataStatus: 'enriched' }
    return song
  }

  const remoteSnapshot = (): RemoteState => {
    const song = playback?.track
    const judged = [...votes.values()]
    return {
      locale,
      mode: karaoke ? 'karaoke' : 'jukebox',
      karaokeAvailable: config.karaokeEnabled,
      now: playback && song ? {
        playId,
        song: toLite(song),
        state: isLoading() ? 'loading' : playback.state,
        elapsed: playback.elapsed,
        duration: song.duration,
        lyricsFit: !karaoke || karaokeLyricsFit,
      } : undefined,
      queue: queue().map(toLite),
      history: history.map(toLite),
      judging: karaoke && playback ? { votes: judged.length, average: judged.length ? judged.reduce((sum, points) => sum + points, 0) / judged.length : 0 } : undefined,
      result: result ? { title: result.song.title, points: result.points, judges: result.judges ?? 0 } : undefined,
      at: Date.now(),
    }
  }

  function runRemoteCommand(clientId: string, command: RemoteCommand) {
    switch (command.type) {
      case 'toggle':
        if (playback) void togglePlay()
        else {
          const next = queue().shift()
          if (next) void startTrack(next)
          else announce(t('status.queueEmpty'), t('status.queueEmptyShort'))
        }
        break
      case 'next': void skipNext(); break
      case 'previous': void skipPrevious(); break
      case 'enqueue': {
        const song = songFromRemote(command.song)
        queue().push(song)
        draw()
        announce(t('status.addedPhone', { title: song.title, count: queue().length }))
        break
      }
      case 'playNext': {
        const song = songFromRemote(command.song)
        queue().unshift(song)
        draw()
        announce(t('status.playNext', { title: song.title }))
        break
      }
      case 'playNow': void startTrack(songFromRemote(command.song)); break
      case 'remove': {
        // The index can be stale by the time it arrives; the id makes it safe.
        if (queue()[command.index]?.id !== command.id) break
        const [removed] = queue().splice(command.index, 1)
        if (view === 'queue') index = Math.max(0, Math.min(index, queue().length - 1))
        draw()
        announce(t('status.removed', { title: removed.title }))
        break
      }
      case 'judge':
        if (!karaoke || !playback) break
        votes.set(clientId, command.points)
        draw()
        break
      case 'reveal':
        if (karaoke && playback) finish()
        break
    }
  }

  async function showRemote() {
    pairing = undefined
    networkIndex = 0
    draw()
    const current = await remote?.pairing()
    if (view !== 'remote') return
    pairing = current
    remotes = current?.remotes ?? remotes
    draw()
  }

  audio.subscribe(event => {
    if (event.type === 'buffering' || event.type === 'error' || event.type === 'ended') {
      const next = event.type === 'buffering' ? event.buffering : false
      if (buffering !== next) { buffering = next; drawPlayer() }
      if (event.type === 'buffering') return
    }
    if (!playback) return
    if (event.type === 'time') {
      playback.elapsed = event.elapsed
      if (event.duration && !playback.track.duration) playback.track.duration = event.duration
      updatePlayerProgress()
      return
    }
    if (event.type === 'state') playback.state = event.state
    if (event.type === 'error') { playback.state = 'stopped'; announce(event.message) }
    if (event.type === 'ended') finish()
    draw()
  })

  // Catalog details for local songs (cover, genre, year, artist) arrive in the
  // background. Songs are updated in place so queue entries, history and the
  // current selection keep pointing at the same objects.
  const detailFields = ['artist', 'album', 'year', 'genre', 'artworkUrl', 'metadataStatus', 'karaoke'] as const
  function mergeLibrarySong(incoming: Song): 'added' | 'updated' | 'same' {
    const existing = librarySongs.find(song => song.id === incoming.id)
    if (!existing) { librarySongs.push(incoming); return 'added' }
    let changed = false
    const target = existing as Record<string, unknown>
    for (const field of detailFields) {
      const value = incoming[field]
      if (value !== undefined && value !== target[field]) { target[field] = value; changed = true }
    }
    // A duration learned from the audio itself is more accurate than a catalog's.
    if (!existing.duration && incoming.duration) { existing.duration = incoming.duration; changed = true }
    return changed ? 'updated' : 'same'
  }

  let enrichmentTimer: ReturnType<typeof setTimeout> | undefined
  function watchEnrichment(pending: number) {
    if (pending <= 0) return
    clearTimeout(enrichmentTimer)
    let last = pending
    let stalled = 0
    const tick = async () => {
      try {
        const latest = await loadLibrary()
        karaokePending = latest.karaokePending
        const selected = selectedSong()
        const changed = latest.songs.map(mergeLibrarySong).some(outcome => outcome !== 'same')
        if (changed) {
          // Details can move a song to another group; keep the cursor on it.
          if (selected) libraryIndex = Math.max(0, library().indexOf(selected))
          if (view === 'library') index = libraryIndex
          draw()
        }
        const outstanding = latest.pending + latest.karaokePending
        stalled = outstanding < last ? 0 : stalled + 1
        last = outstanding
        if (outstanding === 0) {
          if (!changed && karaoke) draw()
          announce(t('status.enrichDone'), t('status.enrichDoneShort'))
          return
        }
      } catch {
        stalled += 1
      }
      // Give up quietly if the lookup is stuck (for example offline); the next
      // launch tries again.
      if (stalled < 30) enrichmentTimer = setTimeout(tick, 6000)
    }
    enrichmentTimer = setTimeout(tick, 6000)
  }

  const importButton = get('import-songs')
  const fileInput = get('song-files') as HTMLInputElement
  const fetchCatalog = async (force = false) => {
    if (catalogLoading && librarySongs.length) return
    catalogLoading = true
    draw()
    announce(t('status.fetching'), t('status.fetchingShort'))
    try {
      const result = await loadCatalog({ queries: config.catalogQueries, replaceSources: config.replaceCatalogSources, cacheMinutes: config.catalogCacheMinutes, maxSongs: config.catalogMaxSongs }, undefined, force, (song, source) => {
        if (!librarySongs.some(existing => existing.id === song.id)) {
          librarySongs.push(song)
          draw()
        }
        announce(t('status.loadedArriving', { count: librarySongs.length, source }), t('status.fetchingShort'))
      })
      const refresh = result.error ? t('status.savedUnavailable') : t('status.discovered', { count: result.inserted, songs: t(result.inserted === 1 ? 'status.song' : 'status.songs') })
      announce(t('status.catalogReady', { count: librarySongs.length, refresh }), t('status.songsReady'))
      karaokePending = result.karaokePending
      watchEnrichment(result.pending + result.karaokePending)
    } catch {
      announce(t('status.catalogFailed'), t('status.catalogUnavailable'))
    } finally {
      catalogLoading = false
      draw()
    }
  }
  get('fetch-songs').addEventListener('click', () => void fetchCatalog(true))
  importButton.addEventListener('click', () => fileInput.click())
  fileInput.addEventListener('change', async () => {
    if (importInProgress) return
    importInProgress = true
    announce(t('status.scanning'), t('status.scanningShort'))
    try {
      const files = Array.from(fileInput.files ?? []).filter(file => file.size > 0)
      const source = { select: async () => files.map(file => ({ file, relativePath: (file as File & { webkitRelativePath?: string }).webkitRelativePath })) }
      const result = await importSongs({ source, reader: new BrowserMetadataReader(), enrichers: [new ItunesMetadataEnricher(), new MusicBrainzEnricher()] }, song => {
        const existing = librarySongs.findIndex(item => item.id === song.id)
        if (existing >= 0) {
          const previous = librarySongs[existing]
          if (previous.audioUrl?.startsWith('blob:') && previous.audioUrl !== song.audioUrl) {
            URL.revokeObjectURL(previous.audioUrl)
            localUrls.delete(previous.audioUrl)
          }
          librarySongs[existing] = song
        } else librarySongs.push(song)
        if (song.audioUrl?.startsWith('blob:')) localUrls.add(song.audioUrl)
        draw()
      })
      announce(t('status.imported', { count: result.imported, tracks: t(result.imported === 1 ? 'status.track' : 'status.tracks') }), t('status.musicReady'))
    } finally { importInProgress = false; fileInput.value = '' }
  })

  window.addEventListener('keydown', event => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return
    // Which keys do what is the `keybindings` setting; this only asks whether the pressed key is bound to an action.
    const is = (action: KeyAction) => keyMatches(event, config.keybindings[action])
    if (!keyActions.some(is)) return
    event.preventDefault()
    const arrow = is('up') || is('down') || is('left') || is('right')
    if (event.repeat && !arrow) return

    if (is('next')) void skipNext()
    else if (is('previous')) void skipPrevious()
    else if (is('group') && view === 'library') {
      const selected = selectedSong()
      grouping = libraryGroupings[(libraryGroupings.indexOf(grouping) + 1) % libraryGroupings.length]
      const reordered = library()
      libraryIndex = Math.max(0, reordered.findIndex(song => song === selected))
      index = libraryIndex
      draw(true)
      announce(t('library.group.changed', { group: groupingLabel(grouping, t) }))
    } else if (is('mode')) {
      if (playback && playback.state !== 'stopped') queue().unshift(playback.track)
      // The current song is put back in line, so its sound must not play on without it.
      stopAudio()
      karaokeVideo = false
      buffering = false
      preloadQueue()
      karaoke = !karaoke
      playback = undefined
      result = undefined
      libraryIndex = 0
      open('library')
      announce(karaoke ? t('status.modeKaraoke') : t('status.modeJukebox'))
    } else if (is('back') && view === 'versions') open(versionsState?.back ?? 'library')
    else if (is('versions') && karaoke && (view === 'library' || view === 'playing')) openVersions()
    else if (is('select') && view === 'versions') void chooseVersion()
    else if (is('library') || is('back')) open('library')
    else if (is('queue')) open('queue')
    else if (is('playing')) open('playing')
    else if (is('remote')) open('remote')
    else if (is('scores') && karaoke) open('scores')
    else if (is('newCode') && view === 'remote') {
      pairing = undefined
      draw()
      void remote?.pairing(true).then(current => { pairing = current; remotes = 0; draw(); announce(t('status.newPairing')) })
    } else if ((is('left') || is('right')) && view === 'remote') {
      const count = pairing?.urls.length ?? 0
      if (count > 1) { networkIndex = (networkIndex + (is('left') ? -1 : 1) + count) % count; draw() }
    } else if (is('demoResult') && karaoke && view === 'playing' && playback?.state === 'playing') finish()
    else if (is('playPause')) togglePlay()
    else if (is('stop') && playback) {
      stopAudio()
      buffering = false
      playback.elapsed = 0
      playback.state = 'stopped'
      draw()
      announce(t('status.stopped'))
    } else if (is('up') || is('down')) {
      const length = view === 'library' ? library().length : view === 'queue' ? queue().length : view === 'scores' ? ranking().length : view === 'versions' ? versionRows() : 0
      if (!length) return
      index = (index + (is('up') ? -1 : 1) + length) % length
      if (view === 'library') libraryIndex = index
      updateSelection(true)
    } else if ((is('left') || is('right')) && view === 'scores') {
      scope = is('left') ? 'global' : 'song'
      index = 0
      draw(true)
    } else if (is('select') && view === 'library') {
      const song = selectedSong()
      queue().push(song)
      draw()
      announce(t('status.added', { title: song.title, count: queue().length }))
    } else if (is('remove') && view === 'queue' && queue().length) {
      const [removed] = queue().splice(index, 1)
      index = Math.max(0, Math.min(index, queue().length - 1))
      draw(true)
      announce(t('status.removed', { title: removed.title }))
    }
  })

  remote = startRemoteHost({
    state: remoteSnapshot,
    library: () => library().map(toLite),
    command: runRemoteCommand,
    remotes: count => {
      remotes = count
      if (view === 'remote') draw()
    },
  })
  draw()
  // Every boot refreshes a rotating slice of the remote catalog. The server
  // persists new discoveries and returns the complete accumulated library.
  void fetchCatalog(true)
  window.addEventListener('beforeunload', () => {
    remote?.close()
    clearTimeout(enrichmentTimer)
    audio.dispose()
    localUrls.forEach(url => URL.revokeObjectURL(url))
  }, { once: true })
}
