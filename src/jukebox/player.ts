import { art, clock, hints, icon, menu, number, songs, songRow, type Song } from './display'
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

export function connect() {
  const get = (id: string) => document.getElementById(id)!
  const scores: Score[] = [
    { song: songs[1], points: 96, date: exampleDate(2) },
    { song: songs[2], points: 92, date: exampleDate(3) },
    { song: songs[0], points: 89, date: exampleDate(5) },
    { song: songs[1], points: 84, date: exampleDate(8) },
  ]
  const queues: [Song[], Song[]] = [[], []]
  let karaoke = false
  let view: View = 'library'
  let scope: 'global' | 'song' = 'global'
  let index = 0
  let libraryIndex = 0
  let playback: Playback | undefined
  let result: Score | undefined
  const audio = new LocalKaraokeEngine()
  let audioSnapshot: AudioPipelineSnapshot = { state: 'idle', singers: [], elapsed: 0, inputLabels: [] }
  const queue = () => queues[karaoke ? 1 : 0]
  const library = () => karaoke ? songs.filter(song => song.karaoke) : songs
  const selectedSong = () => library()[libraryIndex] ?? library()[0]
  const ranking = () => scores
    .filter(item => scope === 'global' || item.song === selectedSong())
    .sort((a, b) => b.points - a.points || b.date.getTime() - a.date.getTime())
  const announce = (message: string) => { get('announcement').textContent = message }
  const playerState = () => playback?.state.toUpperCase() ?? 'IDLE'
  audio.onChange(drawAudioState)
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
    if (playback) {
      playback.state = playback.state === 'playing' ? 'paused' : 'playing'
    } else {
      playback = { track: queue().shift() ?? selectedSong(), elapsed: 0, state: 'playing' }
      if (view === 'queue') index = Math.min(index, Math.max(0, queue().length - 1))
    }
    if (karaoke && playback.state === 'playing') await audio.start([], ['Maya', 'Jules', 'Rin'])
    if (karaoke && playback.state === 'paused') audio.stop()
    announce(`${playerState()}: ${playback.track.title}`)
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
    if (view === 'queue') index = Math.min(index, Math.max(0, queue().length - 1))
    draw()
  }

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

  window.setInterval(() => {
    if (playback?.state !== 'playing') return
    playback.elapsed++
    if (playback.elapsed >= playback.track.duration) finish()
    else {
      drawPlayer()
      const time = document.getElementById('play-time')
      if (time) time.textContent = `${clock(playback.elapsed)} / ${clock(playback.track.duration)}`
    }
  }, 1000)

  draw()
}
