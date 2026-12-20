import { art, clock, hints, icon, menu, number, songs, songRow } from './display'
import type { Song } from '../music/domain'
import { BrowserAudioPlayer, BrowserDirectorySource, BrowserMetadataReader, ItunesMetadataEnricher } from '../music/adapters'
import { importSongs } from '../music/library'
import { MusicBrainzEnricher } from '../music/remote'
import { defaultConfig, type SideAConfig } from './config'
import { LocalKaraokeEngine, type AudioPipelineSnapshot } from './audio-engine'

type View = 'library' | 'queue' | 'playing' | 'scores'
type Score = { song: Song; points: number; date: Date }
type Playback = { track: Song; elapsed: number; state: 'playing' | 'paused' | 'stopped' }
const exampleDate = (daysAgo: number) => {
  const date = new Date()
  date.setDate(date.getDate() - daysAgo)
  return date
}
const dateFormat = new Intl.DateTimeFormat('en', { day: 'numeric', month: 'short', year: 'numeric' })

export function connect(config: SideAConfig = defaultConfig) {
  const get = (id: string) => document.getElementById(id)!
  const scores: Score[] = [
    { song: songs[1], points: 96, date: exampleDate(2) },
    { song: songs[2], points: 92, date: exampleDate(3) },
    { song: songs[0], points: 89, date: exampleDate(5) },
    { song: songs[1], points: 84, date: exampleDate(8) },
  ]
  const queues: [Song[], Song[]] = [[], []]
  const librarySongs: Song[] = [...songs]
  const localUrls = new Set<string>()
  const playerAudio = new BrowserAudioPlayer()
  let importInProgress = false
  let karaoke = config.defaultMode === 'karaoke' && config.karaokeEnabled
  let view: View = 'library'
  let scope: 'global' | 'song' = 'global'
  let index = 0
  let libraryIndex = 0
  let playback: Playback | undefined
  let result: Score | undefined
  const audio = new LocalKaraokeEngine()
  let audioSnapshot: AudioPipelineSnapshot = { state: 'idle', singers: [], elapsed: 0, inputLabels: [] }
  const queue = () => queues[karaoke ? 1 : 0]
  const library = () => karaoke && config.karaokeEnabled ? librarySongs.filter(song => song.karaoke) : librarySongs
  const clampIndex = (value: number, length: number) => Math.max(0, Math.min(value, Math.max(0, length - 1)))
  const selectedFrom = (items: Song[]) => items[clampIndex(index, items.length)] ?? items[0]
  const announce = (message: string, status = message) => {
    get('announcement').textContent = message
    const liveStatus = document.getElementById('live-status')
    if (liveStatus) liveStatus.textContent = status
  }
  const selectedSong = () => library()[libraryIndex] ?? library()[0]
  const ranking = () => scores
    .filter(item => scope === 'global' || item.song === selectedSong())
    .sort((a, b) => b.points - a.points || b.date.getTime() - a.date.getTime())
  const playerState = () => playback?.state.toUpperCase() ?? 'IDLE'
  const drawAudioState = (snapshot: AudioPipelineSnapshot) => {
    audioSnapshot = snapshot
    const status = get('audio-status')
    if (status) status.textContent = snapshot.state === 'listening' ? `LOCAL MIC · ${snapshot.singers.length} VOICES` : snapshot.state === 'error' ? snapshot.error ?? 'MIC ERROR' : snapshot.state.toUpperCase()
    const panel = get('audio-panel')
    if (panel) {
      panel.classList.toggle('is-listening', snapshot.state === 'listening')
      panel.setAttribute('aria-label', snapshot.singers.length ? snapshot.singers.map((singer) => `${singer.name}: ${singer.score} points`).join(', ') : 'Local microphone analysis is idle')
    }
  }
  audio.onChange(drawAudioState)
  function drawPlayer() {
    const song = playback?.track
    const elapsed = playback?.elapsed ?? 0
    const duration = song?.duration ?? 0
    const progress = duration ? elapsed / duration * 100 : 0
    get('player').innerHTML = `
      <div class="player-song"><div class="disc" aria-hidden="true"><i></i></div><div><strong>${song?.title ?? 'Ready to play'}</strong><small>${song?.artist ?? 'Select a record'}</small></div></div>
      <div class="meter" aria-hidden="true"><i style="width:${progress}%"></i></div>
      <div class="player-meta"><span>${clock(elapsed)} / ${clock(duration)}</span><span><i></i> ${playerState()}</span></div>`
  }

  function draw(focus = false) {
    const body = get('selection-body')
    const hadFocus = body.contains(document.activeElement)
    const list = library()
    let heading = ''
    let kicker = ''
    let count = ''

    if (view === 'library' || view === 'queue') {
      const isQueue = view === 'queue'
      const tracks = isQueue ? queue() : list
      index = clampIndex(index, tracks.length)
      heading = isQueue ? 'Play queue' : (karaoke ? 'Pick a karaoke song' : 'Select a record')
      kicker = isQueue ? '02 / PLAY QUEUE' : (karaoke ? '01 / KARAOKE LIBRARY' : '01 / MUSIC LIBRARY')
      count = `${String(tracks.length).padStart(2, '0')} TRACKS`
      body.innerHTML = tracks.length ? `
        <ul class="track-list" role="listbox" aria-label="${heading}" tabindex="0" aria-activedescendant="track-${index}">
        ${tracks.map((song, i) => songRow(song, i, i === index,
          isQueue ? 0 : queue().filter(item => item === song).length,
          karaoke && !isQueue ? scores.filter(item => item.song === song).sort((a, b) => b.points - a.points)[0]?.points : undefined)).join('')}
        </ul>` : `<div class="empty-screen">${icon('queue')}<strong>Nothing in the queue</strong><span>Go to the library and press Enter on a song.</span></div>`
    } else if (view === 'scores') {
      const rows = ranking()
      index = clampIndex(index, rows.length)
      heading = 'Karaoke scoreboard'
      kicker = '04 / HIGH SCORES'
      count = `${String(rows.length).padStart(2, '0')} SCORES`
      body.innerHTML = `
        <div class="score-scope"><span class="${scope === 'global' ? 'active-scope' : ''}">ALL SONGS</span><span class="${scope === 'song' ? 'active-scope' : ''}">THIS SONG</span>${scope === 'song' ? `<strong>${selectedSong().title}</strong>` : ''}</div>
        <p class="score-note">Demo scores · this session only</p>
        ${rows.length ? `<ul class="score-list" tabindex="0" role="listbox" aria-label="Ranked scores" aria-activedescendant="score-${index}">${rows.map(({ song, points, date }, i) => `
          <li role="option" id="score-${i}" aria-selected="${i === index}" class="score-row ${i === index ? 'is-selected' : ''}">
          <span class="accent">${number(i)}</span><span><strong>${song.title}</strong><small>${dateFormat.format(date)}</small></span><strong>${points} <small>PTS</small></strong></li>`).join('')}</ul>` : '<div class="empty-screen"><strong>No scores for this song</strong><span>Finish a demo performance to post a result.</span></div>'}`
    } else {
      const track = playback?.track
      heading = result ? 'Performance result' : 'Now playing'
      kicker = result ? '03 / KARAOKE RESULT' : '03 / PLAYER'
      count = result ? 'SCORE' : playerState()
      body.innerHTML = result ? `
        <div class="performance"><div class="performance-art">${icon('score')}</div><strong class="result-score">${result.points}<small> / 100</small></strong>
        <h3>${result.song.title}</h3><p>${dateFormat.format(result.date)} · Demo result</p><p>Saved to the scoreboard for this session.</p></div>` :
        `<div class="performance"><div class="performance-art">${track ? art(track) : icon(karaoke ? 'mic' : 'record')}</div>
        <h3>${track?.title ?? 'Ready when you are'}</h3><p>${track ? `${track.artist} · ${track.year}` : 'Select a song or start the queue.'}</p>
        <p id="play-time">${track ? `${clock(playback!.elapsed)} / ${clock(track.duration)}` : ''}</p><p class="demo-note">${karaoke && audioSnapshot.state === 'listening' ? `${audioSnapshot.singers.map((singer) => `${singer.name}: ${singer.score}`).join(' · ') || 'Listening for singers'}` : `Demo playback · no audio${karaoke ? ' or microphone' : ''}`}</p></div>`
    }

    get('mode').innerHTML = `<span class="lamp"></span> ${karaoke ? 'KARAOKE MODE' : 'JUKEBOX MODE'}`
    get('mode').closest('.machine')!.classList.toggle('karaoke', karaoke)
    get('view-title').textContent = heading
    get('view-kicker').textContent = kicker
    get('view-count').textContent = count
    get('menu-list').innerHTML = menu(karaoke, view)
    get('hints').innerHTML = hints(karaoke, view)
    get('queue-count').textContent = String(queue().length).padStart(2, '0')
    get('queue-preview').innerHTML = queue().length
      ? `<ol>${queue().slice(0, 2).map((item, i) => `<li><span class="accent">${number(i)}</span><strong>${item.title}</strong></li>`).join('')}${queue().length > 2 ? `<li>+${queue().length - 2} more</li>` : ''}</ol>`
      : `<div class="queue-empty"><strong>Queue is empty</strong><small>Press Enter to add a ${karaoke ? 'song' : 'record'}.</small></div>`
    drawPlayer()
    if (focus || hadFocus) {
      const listbox = body.querySelector<HTMLElement>('[role="listbox"]')
      listbox?.focus({ preventScroll: true })
      const active = listbox?.querySelector<HTMLElement>('[aria-selected="true"]')
      if (active && listbox) {
        const top = active.getBoundingClientRect().top - listbox.getBoundingClientRect().top
        listbox.scrollTop = Math.max(0, top + active.offsetHeight - listbox.clientHeight)
      }
    }
  }

  function open(next: View) {
    view = next
    if (view === 'scores') scope = 'global'
    index = next === 'library' ? libraryIndex : 0
    draw(true)
    announce(get('view-title').textContent ?? '')
  }

  async function togglePlay() {
    result = undefined
    const track = selectedFrom(queue()) ?? selectedSong()
    if (playback) {
      if (playback.state === 'playing') { playerAudio.pause(); playback.state = 'paused' }
      else { try { await playerAudio.play(); playback.state = 'playing' } catch { announce('Unable to play this audio source.') } }
    } else if (track) {
      const queuedTrack = queue().shift()
      playback = { track: queuedTrack ?? track, elapsed: 0, state: 'playing' }
      if (view === 'queue') index = Math.min(index, Math.max(0, queue().length - 1))
      try { await playerAudio.load(track); await playerAudio.play() } catch { playback.state = 'stopped'; announce(`${track.title} has no playable local audio.`) }
    }
    if (playback && karaoke && playback.state === 'playing') await audio.start([], ['Maya', 'Jules', 'Rin'])
    if (playback && karaoke && playback.state === 'paused') audio.stop()
    if (playback) announce(`${playerState()}: ${playback.track.title}`)
    draw()
  }

  function finish() {
    if (!playback) return
    if (karaoke) {
      audio.stop()
      const liveScore = audioSnapshot.singers[0]?.score
      result = { song: playback.track, points: liveScore && liveScore > 0 ? liveScore : 78 + (playback.track.art * 3 + scores.length) % 21, date: new Date() }
      scores.push(result)
      playback = undefined
      open('playing')
      announce(`Demo score: ${result.points} points for ${result.song.title}`)
      return
    }
    const next = queue().shift()
    playback = next ? { track: next, elapsed: 0, state: 'playing' } : undefined
    if (next) void playerAudio.load(next).then(() => playerAudio.play()).catch(() => announce(`Unable to play ${next.title}.`))
    if (view === 'queue') index = Math.min(index, Math.max(0, queue().length - 1))
    draw()
  }

  playerAudio.subscribe(event => {
    if (!playback) return
    if (event.type === 'time') { playback.elapsed = event.elapsed; if (event.duration && !playback.track.duration) playback.track.duration = event.duration }
    if (event.type === 'state') playback.state = event.state
    if (event.type === 'error') { playback.state = 'stopped'; announce(event.message) }
    if (event.type === 'ended') finish()
    draw()
  })

  const importButton = get('import-songs')
  const fileInput = get('song-files') as HTMLInputElement
  get('fetch-songs').addEventListener('click', async () => {
    announce('Fetching catalog sources in parallel…', 'Fetching songs')
    const queries = ['classic rock', 'jazz standards']
    const providers = [new ItunesMetadataEnricher(), new MusicBrainzEnricher()]
    const results = await Promise.allSettled(queries.flatMap(query => providers.map(provider => provider.enrich({ title: query }))))
    const fetched = results.flatMap(result => result.status === 'fulfilled' && result.value?.title ? [result.value] : [])
    fetched.forEach((metadata, offset) => {
      const remoteSong: Song = { id: `remote:${metadata.title}:${metadata.artist ?? ''}`, title: metadata.title!, artist: metadata.artist ?? 'Unknown artist', album: metadata.album, year: metadata.year, genre: metadata.genre, duration: metadata.duration ?? 0, artworkUrl: metadata.artworkUrl, audioUrl: undefined, source: 'remote', karaoke: false, art: (librarySongs.length + offset) % 8, metadataStatus: 'enriched' }
      if (!librarySongs.some(song => song.id === remoteSong.id)) { librarySongs.push(remoteSong); draw() }
    })
    announce(`Fetched ${fetched.length} records; each provider was allowed to fail independently.`)
  })
  importButton.addEventListener('click', () => fileInput.click())
  fileInput.addEventListener('change', async () => {
    if (importInProgress) return
    importInProgress = true
    announce('Scanning local music…', 'Scanning music')
    try {
      const files = Array.from(fileInput.files ?? []).filter(file => file.size > 0)
      const source = { select: async () => files.map(file => ({ file, relativePath: (file as File & { webkitRelativePath?: string }).webkitRelativePath })) }
      const result = await importSongs({ source, reader: new BrowserMetadataReader(), enrichers: [new ItunesMetadataEnricher(), new MusicBrainzEnricher()] }, song => {
        const existing = librarySongs.findIndex(item => item.id === song.id)
        if (existing >= 0) {
          const previous = librarySongs[existing]
          if (previous.audioUrl?.startsWith('blob:') && previous.audioUrl !== song.audioUrl) URL.revokeObjectURL(previous.audioUrl)
          librarySongs[existing] = song
        } else librarySongs.push(song)
        if (song.audioUrl?.startsWith('blob:')) localUrls.add(song.audioUrl)
        draw()
      })
      announce(`Imported ${result.imported} local track${result.imported === 1 ? '' : 's'}. Metadata providers were queried in parallel.`, 'Music ready')
    } finally { importInProgress = false; fileInput.value = '' }
  })

  window.addEventListener('keydown', event => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return
    const key = event.key.toLowerCase()
    if (!['1', '2', '3', '4', 'k', 'x', 'd', ' ', 'escape', 'enter', 'delete', 'backspace', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(key)) return
    event.preventDefault()
    if (event.repeat && !key.startsWith('arrow')) return

    if (key === 'k') {
      if (playback && playback.state !== 'stopped') queue().unshift(playback.track)
      karaoke = !karaoke
      playback = undefined
      result = undefined
      libraryIndex = 0
      open('library')
      announce(karaoke ? 'Karaoke mode' : 'Jukebox mode')
    } else if (key === '1' || key === 'escape') open('library')
    else if (key === '2') open('queue')
    else if (key === '3') open('playing')
    else if (key === '4' && karaoke) open('scores')
    else if (key === 'd' && karaoke && view === 'playing' && playback?.state === 'playing') finish()
    else if (key === ' ') togglePlay()
    else if (key === 'x' && playback) {
      audio.stop()
      playback.elapsed = 0
      playback.state = 'stopped'
      draw()
      announce('Playback stopped')
    } else if (key === 'arrowup' || key === 'arrowdown') {
      const length = view === 'library' ? library().length : view === 'queue' ? queue().length : view === 'scores' ? ranking().length : 0
      if (!length) return
      index = (index + (key === 'arrowup' ? -1 : 1) + length) % length
      if (view === 'library') libraryIndex = index
      draw(true)
    } else if ((key === 'arrowleft' || key === 'arrowright') && view === 'scores') {
      scope = key === 'arrowleft' ? 'global' : 'song'
      index = 0
      draw(true)
    } else if (key === 'enter' && view === 'library') {
      const song = selectedSong()
      queue().push(song)
      draw()
      announce(`${song.title} added to queue. ${queue().length} tracks queued.`)
    } else if ((key === 'delete' || key === 'backspace') && view === 'queue' && queue().length) {
      const [removed] = queue().splice(index, 1)
      index = Math.max(0, Math.min(index, queue().length - 1))
      draw(true)
      announce(`${removed.title} removed from queue`)
    }
  })

  draw()
  window.addEventListener('beforeunload', () => {
    audio.dispose()
    localUrls.forEach(url => URL.revokeObjectURL(url))
  }, { once: true })
}
