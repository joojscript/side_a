import type { Song } from '../music/domain'
export type { Song } from '../music/domain'
import { defaultConfig, type SideAConfig } from './config'
import type { Pairing } from '../remote/protocol'
import { createTranslator, type Translate } from '../i18n'
import { qrSvg } from '../remote/qr'
import { actionLabel, actionWord, defaultKeybindings, type KeyAction, type KeyBindings } from './keybindings'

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

export const songRow = (song: Song, index: number, selected: boolean, queued = 0, best?: number, heading?: string, t: Translate = createTranslator('en-US').t) => `
  ${heading ? `<li class="track-group" role="presentation"><span>${escapeHtml(heading)}</span></li>` : ''}
  <li id="track-${index}" role="option" aria-selected="${selected}" class="track ${selected ? 'is-selected' : ''}">
    <span class="track-index">${selected ? '<span aria-hidden="true">▸</span>' : number(index)}</span><span class="artwork-frame">${art(song)}${song.artworkUrl ? `<img class="sleeve artwork-image" src="${escapeHtml(song.artworkUrl)}" alt="" loading="lazy" onload="this.classList.add('is-loaded')" />` : ''}</span>
    <span class="track-text"><strong>${escapeHtml(song.title)}</strong><small>${escapeHtml(song.artist)}${song.album ? ` <span>·</span> ${escapeHtml(song.album)}` : ''} <span>·</span> ${song.year ?? '—'}${song.source === 'local' ? ` · ${t('library.local')}` : song.source === 'remote' ? ` · ${t('library.online')}` : ''}</small></span>
    <span class="track-end">${best !== undefined ? `<small class="row-best">${best} pts</small>` : ''}${queued ? `<small class="row-best">+${queued}</small>` : ''}<time>${clock(song.duration)}</time></span>
  </li>`

const key = (symbol: string, label: string) => `<div class="key-pair"><kbd>${escapeHtml(symbol)}</kbd><span>${label}</span></div>`
export const hints = (mode: boolean, view: string, multipleNetworks = false, grouping = 'A–Z', t: Translate = createTranslator('en-US').t, bindings: KeyBindings = defaultKeybindings) => {
  /** One hint for one or two actions shown together ("↑ ↓"); nothing when the actions have no key. */
  const hint = (actions: KeyAction[], label: string) => {
    const symbols = actions.flatMap(action => actionLabel(bindings, action) ?? [])
    return symbols.length ? key(symbols.join(' '), label) : ''
  }
  if (view === 'remote') return (multipleNetworks ? hint(['left', 'right'], t('hint.address')) : '') + hint(['newCode'], t('hint.newCode')) + hint(['back'], t('hint.back'))
  if (view === 'versions') return hint(['up', 'down'], t('hint.browse')) + hint(['select'], t('hint.useVersion')) + hint(['back'], t('hint.back'))
  if (view === 'scores') return hint(['up', 'down'], t('hint.browse')) + hint(['left', 'right'], t('hint.scope')) + hint(['back'], t('hint.back'))
  if (view === 'queue') return hint(['up', 'down'], t('hint.browse')) + hint(['remove'], t('hint.remove')) + hint(['playPause'], t('hint.playPause')) + hint(['back'], t('hint.back'))
  if (view === 'playing') return hint(['playPause'], t('hint.playPause')) + hint(['stop'], t('hint.stop')) + (mode ? hint(['versions'], t('hint.versions')) + hint(['demoResult'], t('hint.demoResult')) : '') + hint(['back'], t('hint.back'))
  return hint(['up', 'down'], t('hint.browse')) + hint(['group'], t('hint.group', { group: grouping })) + hint(['select'], t('hint.addQueue')) + hint(['playPause'], t('hint.playPause')) + hint(['stop'], t('hint.stop')) + (mode ? hint(['versions'], t('hint.versions')) : '')
}

export const cabinet = (config: SideAConfig = defaultConfig) => {
  const { t } = createTranslator(config.locale)
  return `
  <div class="machine">
    <span class="neon neon-left" aria-hidden="true"></span><span class="neon neon-right" aria-hidden="true"></span>
    <main class="console">
      <header class="masthead">
        <div class="brand-over"><i></i> ${t('brand.system')} <i></i></div>
        <div class="brand"><span>${icon('spark')}</span><h1>${escapeHtml(config.appName)}</h1><span>${icon('spark')}</span></div>
        <div class="brand-under"><i></i> ${t('brand.modes')} <i></i></div>
      </header>
      <div class="mode-strip">
        <div class="section-label" id="mode"><span class="lamp"></span> ${t('mode.jukebox')}</div>
        <div class="mode-hint">${actionLabel(config.keybindings, 'mode') ? `<kbd>${escapeHtml(actionLabel(config.keybindings, 'mode')!)}</kbd> ` : ''}${t('mode.switch')}</div>
      </div>
      <div class="deck">
        <section class="selection panel" aria-labelledby="view-title">
          <div class="selection-head">
            <div class="selection-heading"><span class="section-label accent" id="view-kicker">${t('library.kicker')}</span><h2 id="view-title">${t('library.title')}</h2></div>
            <span id="view-count" class="counter">${t('library.tracks', { count: '08' })}</span><button id="import-songs" class="import-button" type="button">${t('library.import')}</button><button id="fetch-songs" class="import-button" type="button">${t('library.fetch')}</button><input id="song-files" class="visually-hidden" type="file" accept="audio/*,.mp3,.wav,.m4a,.aac,.ogg,.oga,.opus,.webm,.flac" multiple aria-label="${t('library.chooseFiles')}" />
          </div>
          <div id="karaoke-stage" class="karaoke-stage" aria-label="${t('karaoke.stage')}"></div>
          <div id="selection-body" class="selection-body"><ul class="track-list" role="listbox" aria-label="Song library" tabindex="0" aria-activedescendant="track-0">${songs.map((song, i) => songRow(song, i, i === 0, 0, undefined, undefined, t)).join('')}</ul></div>
          <div id="singers" class="singers" aria-label="${t('scoring.heading')}" hidden></div>
          <div class="key-strip" id="hints" aria-label="${t('footer.control')}">${hints(false, 'library', false, t('library.group.alphabetical'), t, config.keybindings)}</div>
        </section>
        <aside class="side-stack" aria-label="Player and cabinet menu">
          <section class="status panel" id="audio-panel" aria-label="Now playing and local audio analysis">
            <h2 class="section-label">${icon('record')} ${t('player.heading')} <span id="audio-status" class="audio-status">${t('player.localMicIdle')}</span></h2>
            <div class="player-content" id="player">
              <div class="player-song"><div class="disc" aria-hidden="true"><i></i></div><div><strong>${t('player.ready')}</strong><small>${t('player.select')}</small></div></div>
              <div class="meter" aria-hidden="true"></div><div class="player-meta"><span>0:00 / 0:00</span><span><i></i> ${t('player.idle')}</span></div>
            </div>
          </section>
          <section class="queue panel" aria-label="Up next">
            <h2 class="section-label">${icon('queue')} ${t('queue.heading')} <span class="counter" id="queue-count">00</span></h2>
            <div id="queue-preview" class="queue-content"><div class="queue-empty"><strong>${t('queue.emptyPreview')}</strong><small>${t('queue.emptyPreviewBody', { item: t('queue.item.record'), key: escapeHtml(actionWord(config.keybindings, 'select', t)) })}</small></div></div>
          </section>
          <section class="menu panel" aria-label="Cabinet menu">
            <h2 class="section-label"><span class="menu-mark" aria-hidden="true">✦</span> ${t('cabinet.menu')}</h2>
            <ul id="menu-list" class="menu-list">${menu(false, 'library', t, config.keybindings)}</ul>
          </section>
        </aside>
      </div>
      <footer class="footer"><span class="live-status" aria-live="polite"><i class="lamp"></i> <span class="live-status-window"><span id="live-status">READY</span></span></span><span class="footer-center">${t('footer.control')}</span><span class="footer-model">MODEL ${config.model}</span></footer>
      <div id="announcement" class="sr-only" aria-live="polite"></div>
    </main>
  </div>`
}

export const menu = (karaoke: boolean, view: string, t: Translate = createTranslator('en-US').t, bindings: KeyBindings = defaultKeybindings) => ([
  ['library', karaoke ? t('cabinet.menu.karaoke') : t('cabinet.menu.library')],
  ['queue', t('cabinet.menu.queue')],
  ['playing', t('cabinet.menu.playing')],
  ['remote', t('cabinet.menu.remote')],
  ...(karaoke ? [['scores', t('cabinet.menu.scores')]] : []),
] as [KeyAction, string][]).map(([name, label]) => `<li ${name === view ? 'aria-current="page" class="current"' : ''}>${actionLabel(bindings, name) ? `<kbd>${escapeHtml(actionLabel(bindings, name)!)}</kbd>` : ''}<span>${label}</span>${name === view ? '<span class="menu-arrow" aria-hidden="true">›</span>' : ''}</li>`).join('')

export type RemoteView = { pairing?: Pairing; selected: number; remotes: number }

/** The Remote Control screen: a QR code plus plain-language pairing steps. */
export const remotePanel = ({ pairing, selected, remotes }: RemoteView, t: Translate = createTranslator('en-US').t) => {
  if (!pairing) return `<div class="empty-screen catalog-loading"><span class="loading-spinner" aria-hidden="true"></span><strong>${t('remotePanel.opening')}</strong><span>${t('remotePanel.openingBody')}</span></div>`
  const target = pairing.urls[Math.min(selected, pairing.urls.length - 1)]
  if (!target) {
    return `<div class="empty-screen">${icon('queue')}<strong>${pairing.error ? t('remotePanel.failed') : t('remotePanel.noNetwork')}</strong><span>${escapeHtml(pairing.error ?? t('remotePanel.noNetworkBody'))}</span></div>`
  }
  const address = target.url.replace(/^http:\/\//, '')
  const link = `<span class="remote-host">${escapeHtml(address.split('/')[0])}</span><span class="remote-path">/${escapeHtml(address.split('/').slice(1).join('/'))}</span>`
  return `
    <div class="remote-panel">
      <figure class="remote-code">
        <div class="qr-plate">${qrSvg(target.url, t('remotePanel.qrAlt'))}</div>
        <figcaption>${target.kind === 'bonjour' ? t('remotePanel.recommended') : t('remotePanel.fallback')} · ${t('remotePanel.scan')}</figcaption>
      </figure>
      <div class="remote-info">
        <h3>${t('remotePanel.heading')}</h3>
        <p class="remote-lede">${t('remotePanel.lede')}</p>
        <ol class="remote-steps">
          <li><span class="step-number">1</span><div><strong>${t('remotePanel.step1')}</strong><small>${t('remotePanel.step1Body')}</small></div></li>
          <li><span class="step-number">2</span><div><strong>${t('remotePanel.step2')}</strong><small>${t('remotePanel.step2Body')}</small></div></li>
          <li><span class="step-number">3</span><div><strong>${t('remotePanel.step3')}</strong><small>${t('remotePanel.step3Body')}</small></div></li>
        </ol>
        <div class="remote-link"><small>${t('remotePanel.typeAddress')}</small><code>${link}</code>${pairing.urls.length > 1 ? `<small class="remote-network">${t('remotePanel.option', { current: selected + 1, total: pairing.urls.length, name: target.name })}</small>` : ''}</div>
        <div class="remote-status ${remotes ? 'is-connected' : ''}" role="status"><span class="lamp" aria-hidden="true"></span>${remotes ? t('remotePanel.deviceConnected', { count: remotes, devices: t(remotes === 1 ? 'remotePanel.device' : 'remotePanel.devices') }) : t('remotePanel.waitingDevice')}</div>
      </div>
    </div>`
}
