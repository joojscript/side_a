import type { Song } from '../music/domain'
export type { Song } from '../music/domain'
import { defaultConfig, type SideAConfig } from './config'
import type { Pairing } from '../remote/protocol'
import { qrSvg } from '../remote/qr'

// Songs are loaded from the configured catalog service at runtime. Keeping this
// empty prevents stale hard-coded records from being shown before the response.
export const songs: Song[] = []
export const clock = (seconds: number) => {
  const wholeSeconds = Math.max(0, Math.floor(seconds))
  return `${Math.floor(wholeSeconds / 60)}:${String(wholeSeconds % 60).padStart(2, '0')}`
}
export const number = (index: number) => String(index + 1).padStart(2, '0')

const paths = {
  record: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2"/><path d="M5.5 12a6.5 6.5 0 0 1 6.5-6.5M18.5 12a6.5 6.5 0 0 1-6.5 6.5"/>',
  queue: '<path d="M3 6h14M3 12h14M3 18h10m4-3 4 3-4 3z"/>',
  music: '<path d="M9 18V5l11-3v13M9 18c0 3-6 4-6 1s6-4 6-1Zm11-3c0 3-6 4-6 1s6-4 6-1Z"/>',
  mic: '<rect x="9" y="2" width="6" height="13" rx="3"/><path d="M5 11v1a7 7 0 0 0 14 0v-1m-7 8v3m-3 0h6"/>',
  score: '<path d="M8 3h8v6a4 4 0 0 1-8 0zM8 5H4v2a4 4 0 0 0 4 4m8-6h4v2a4 4 0 0 1-4 4m-4 2v6m-4 2h8"/>',
  spark: '<path d="M12 1c0 7-4 11-11 11 7 0 11 4 11 11 0-7 4-11 11-11-7 0-11-4-11-11Z" fill="currentColor" stroke="none"/>',
}
export const icon = (name: keyof typeof paths) => `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${paths[name]}</svg>`
export { art } from './sleeve'
import { art } from './sleeve'

export const escapeHtml = (value: string) => value.replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]!)

export const songRow = (song: Song, index: number, selected: boolean, queued = 0, best?: number, heading?: string) => `
  ${heading ? `<li class="track-group" role="presentation"><span>${escapeHtml(heading)}</span></li>` : ''}
  <li id="track-${index}" role="option" aria-selected="${selected}" class="track ${selected ? 'is-selected' : ''}">
    <span class="track-index">${selected ? '<span aria-hidden="true">▸</span>' : number(index)}</span><span class="artwork-frame">${art(song)}${song.artworkUrl ? `<img class="sleeve artwork-image" src="${escapeHtml(song.artworkUrl)}" alt="" loading="lazy" onload="this.classList.add('is-loaded')" />` : ''}</span>
    <span class="track-text"><strong>${escapeHtml(song.title)}</strong><small>${escapeHtml(song.artist)}${song.album ? ` <span>·</span> ${escapeHtml(song.album)}` : ''} <span>·</span> ${song.year ?? '—'}${song.source === 'local' ? ' · LOCAL' : song.source === 'remote' ? ' · ONLINE' : ''}</small></span>
    <span class="track-end">${best !== undefined ? `<small class="row-best">${best} pts</small>` : ''}${queued ? `<small class="row-best">+${queued}</small>` : ''}<time>${clock(song.duration)}</time></span>
  </li>`

const key = (symbol: string, label: string) => `<div class="key-pair"><kbd>${symbol}</kbd><span>${label}</span></div>`
export const hints = (mode: boolean, view: string, multipleNetworks = false, grouping = 'A–Z') => {
  if (view === 'remote') return (multipleNetworks ? key('← →', 'Address') : '') + key('R', 'New code') + key('Esc', 'Back')
  if (view === 'scores') return key('↑ ↓', 'Browse') + key('← →', 'Scope') + key('Esc', 'Back')
  if (view === 'queue') return key('↑ ↓', 'Browse') + key('Del', 'Remove') + key('Space', 'Play / Pause') + key('Esc', 'Back')
  if (view === 'playing') return key('Space', 'Play / Pause') + key('X', 'Stop') + (mode ? key('D', 'Demo result') : '') + key('Esc', 'Back')
  return key('↑ ↓', 'Browse') + key('G', `Group: ${grouping}`) + key('↵', 'Add to queue') + key('Space', 'Play / Pause') + key('X', 'Stop')
}

export const cabinet = (config: SideAConfig = defaultConfig) => `
  <div class="machine">
    <span class="neon neon-left" aria-hidden="true"></span><span class="neon neon-right" aria-hidden="true"></span>
    <main class="console">
      <header class="masthead">
        <div class="brand-over"><i></i> HIGH FIDELITY MUSIC SYSTEM <i></i></div>
        <div class="brand"><span>${icon('spark')}</span><h1>THE SIDE A</h1><span>${icon('spark')}</span></div>
        <div class="brand-under"><i></i> JUKEBOX <b>◆</b> KARAOKE <i></i></div>
      </header>
      <div class="mode-strip">
        <div class="section-label" id="mode"><span class="lamp"></span> JUKEBOX MODE</div>
        <div class="mode-hint"><kbd>K</kbd> Switch mode</div>
      </div>
      <div class="deck">
        <section class="selection panel" aria-labelledby="view-title">
          <div class="selection-head">
            <div class="selection-heading"><span class="section-label accent" id="view-kicker">01 / MUSIC LIBRARY</span><h2 id="view-title">Select a record</h2></div>
            <span id="view-count" class="counter">08 TRACKS</span><button id="import-songs" class="import-button" type="button">＋ IMPORT MUSIC</button><button id="fetch-songs" class="import-button" type="button">↗ FETCH SOURCES</button><input id="song-files" class="visually-hidden" type="file" accept="audio/*,.mp3,.wav,.m4a,.aac,.ogg,.oga,.opus,.webm,.flac" multiple aria-label="Choose audio files" />
          </div>
          <div id="selection-body" class="selection-body"><ul class="track-list" role="listbox" aria-label="Song library" tabindex="0" aria-activedescendant="track-0">${songs.map((song, i) => songRow(song, i, i === 0)).join('')}</ul></div>
          <div class="key-strip" id="hints" aria-label="Keyboard controls">${hints(false, 'library')}</div>
        </section>
        <aside class="side-stack" aria-label="Player and cabinet menu">
          <section class="status panel" id="audio-panel" aria-label="Now playing and local audio analysis">
            <h2 class="section-label">${icon('record')} NOW PLAYING <span id="audio-status" class="audio-status">LOCAL MIC · IDLE</span></h2>
            <div class="player-content" id="player">
              <div class="player-song"><div class="disc" aria-hidden="true"><i></i></div><div><strong>Ready to play</strong><small>Select a record</small></div></div>
              <div class="meter" aria-hidden="true"></div><div class="player-meta"><span>0:00 / 0:00</span><span><i></i> IDLE</span></div>
            </div>
          </section>
          <section class="queue panel" aria-label="Up next">
            <h2 class="section-label">${icon('queue')} UP NEXT <span class="counter" id="queue-count">00</span></h2>
            <div id="queue-preview" class="queue-content"><div class="queue-empty"><strong>Queue is empty</strong><small>Press Enter to add a record.</small></div></div>
          </section>
          <section class="menu panel" aria-label="Cabinet menu">
            <h2 class="section-label"><span class="menu-mark" aria-hidden="true">✦</span> CABINET MENU</h2>
            <ul id="menu-list" class="menu-list">${menu(false, 'library')}</ul>
          </section>
        </aside>
      </div>
      <footer class="footer"><span class="live-status" aria-live="polite"><i class="lamp"></i> <span class="live-status-window"><span id="live-status">READY</span></span></span><span class="footer-center">KEYBOARD CONTROL ONLY</span><span class="footer-model">MODEL ${config.model}</span></footer>
      <div id="announcement" class="sr-only" aria-live="polite"></div>
    </main>
  </div>`

export const menu = (karaoke: boolean, view: string) => [
  ['1', 'library', karaoke ? 'Karaoke library' : 'Music library'],
  ['2', 'queue', 'Play queue'],
  ['3', 'playing', 'Now playing'],
  ['4', 'remote', 'Remote Control'],
  ...(karaoke ? [['5', 'scores', 'Scoreboard']] : []),
].map(([shortcut, name, label]) => `<li ${name === view ? 'aria-current="page" class="current"' : ''}><kbd>${shortcut}</kbd><span>${label}</span>${name === view ? '<span class="menu-arrow" aria-hidden="true">›</span>' : ''}</li>`).join('')

export type RemoteView = { pairing?: Pairing; selected: number; remotes: number }

/** The Remote Control screen: a QR code plus plain-language pairing steps. */
export const remotePanel = ({ pairing, selected, remotes }: RemoteView) => {
  if (!pairing) return `<div class="empty-screen catalog-loading"><span class="loading-spinner" aria-hidden="true"></span><strong>Opening the remote…</strong><span>Getting this jukebox ready for your phone.</span></div>`
  const target = pairing.urls[Math.min(selected, pairing.urls.length - 1)]
  if (!target) {
    return `<div class="empty-screen">${icon('queue')}<strong>${pairing.error ? 'The remote could not start' : 'No network found'}</strong><span>${escapeHtml(pairing.error ?? 'Connect this computer to Wi-Fi or a network, then open this screen again.')}</span></div>`
  }
  const address = target.url.replace(/^http:\/\//, '')
  const link = `<span class="remote-host">${escapeHtml(address.split('/')[0])}</span><span class="remote-path">/${escapeHtml(address.split('/').slice(1).join('/'))}</span>`
  return `
    <div class="remote-panel">
      <figure class="remote-code">
        <div class="qr-plate">${qrSvg(target.url, 'QR code that opens the remote control on your phone')}</div>
        <figcaption>${target.kind === 'bonjour' ? 'Recommended · iPhone & Android' : 'Direct IP fallback'} · scan with camera</figcaption>
      </figure>
      <div class="remote-info">
        <h3>Your phone is the remote.</h3>
        <p class="remote-lede">Queue songs, skip tracks and — in karaoke — judge the singer, all from the couch.</p>
        <ol class="remote-steps">
          <li><span class="step-number">1</span><div><strong>Join the same Wi-Fi</strong><small>Your phone and this jukebox need to be on the same network.</small></div></li>
          <li><span class="step-number">2</span><div><strong>Scan the code</strong><small>Open your camera and point it at the code. Tap the link that appears — there is nothing to install.</small></div></li>
          <li><span class="step-number">3</span><div><strong>Take control</strong><small>Search for songs, add them to the queue and rate each performance.</small></div></li>
        </ol>
        <div class="remote-link"><small>Can’t scan? Type this address into your phone’s browser</small><code>${link}</code>${pairing.urls.length > 1 ? `<small class="remote-network">Option ${selected + 1} of ${pairing.urls.length} · ${escapeHtml(target.name)}</small>` : ''}</div>
        <div class="remote-status ${remotes ? 'is-connected' : ''}" role="status"><span class="lamp" aria-hidden="true"></span>${remotes ? `${remotes} device${remotes === 1 ? '' : 's'} connected` : 'Waiting for a device'}</div>
      </div>
    </div>`
}
