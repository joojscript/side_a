import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { handleRemote } from './api'
import { getHub } from './hub'

const lan = { lan: true, source: '10.0.0.8' }
const local = { lan: false, source: 'local', startLan: async () => 4322 }
const request = (path: string, init?: RequestInit & { host?: string }) =>
  new Request(`http://127.0.0.1:4321${path}`, { ...init, headers: { host: init?.host ?? '127.0.0.1:4321', ...(init?.headers as Record<string, string>) } })

async function readEvents(response: Response, count: number) {
  const reader = response.body!.getReader()
  const decoder = new TextDecoder()
  const events: { event: string; data: unknown }[] = []
  let buffer = ''
  while (events.length < count) {
    const { value, done } = await reader.read()
    if (done) break
    buffer += decoder.decode(value)
    for (const block of buffer.split('\n\n').slice(0, -1)) {
      const event = /event: (.+)/.exec(block)?.[1]
      const data = /data: (.+)/.exec(block)?.[1]
      if (event && data) events.push({ event, data: JSON.parse(data) })
    }
    buffer = buffer.slice(buffer.lastIndexOf('\n\n') + 2)
  }
  return { events, reader }
}

beforeEach(() => {
  const scope = globalThis as unknown as Record<string, unknown>
  delete scope.__sideARemoteHub
})
afterEach(() => vi.restoreAllMocks())

describe('pairing protection', () => {
  it('rejects remote calls without the current code', async () => {
    const hub = getHub()
    for (const path of ['/api/remote/events?cid=abcdef', '/api/remote/search?q=beatles', '/api/remote/lyrics?title=yesterday', '/api/remote/ping']) {
      expect((await handleRemote(request(path), lan)).status).toBe(401)
    }
    expect((await handleRemote(request(`/api/remote/ping?t=${hub.token}`), lan)).status).toBe(200)
    expect((await handleRemote(request('/api/remote/ping?t=wrong'), lan)).status).toBe(401)
  })

  it('throttles a source that keeps guessing', async () => {
    for (let attempt = 0; attempt < 40; attempt += 1) await handleRemote(request('/api/remote/ping?t=guess'), lan)
    const hub = getHub()
    const blocked = await handleRemote(request(`/api/remote/ping?t=${hub.token}`), lan)
    expect(blocked.status).toBe(429)
    expect((await handleRemote(request(`/api/remote/ping?t=${hub.token}`), { ...lan, source: '10.0.0.9' })).status).toBe(200)
  })

  it('never exposes host endpoints to the network', async () => {
    expect((await handleRemote(request('/api/remote/host/pairing'), lan)).status).toBe(404)
    expect((await handleRemote(request('/api/remote/host/state', { method: 'PUT', body: '{}' }), lan)).status).toBe(404)
  })

  it('only serves host endpoints to loopback hosts and same-origin callers', async () => {
    expect((await handleRemote(request('/api/remote/host/pairing', { host: 'evil.example:4321' }), local)).status).toBe(403)
    expect((await handleRemote(request('/api/remote/host/pairing', { headers: { 'sec-fetch-site': 'cross-site' } }), local)).status).toBe(403)
    const ok = await handleRemote(request('/api/remote/host/pairing', { headers: { 'sec-fetch-site': 'same-origin' } }), local)
    expect(ok.status).toBe(200)
    const body = await ok.json()
    expect(body.remotes).toBe(0)
    expect(Array.isArray(body.urls)).toBe(true)
    for (const item of body.urls) expect(item.url).toContain(`:4322/remote?t=${getHub().token}`)
  })
})

describe('relay', () => {
  it('delivers phone commands to the newest jukebox window and validates them', async () => {
    const hub = getHub()
    const host = await handleRemote(request('/api/remote/host/events'), local)
    const hostStream = readEvents(host, 2)
    const post = (command: unknown) => handleRemote(request(`/api/remote/command?t=${hub.token}`, { method: 'POST', body: JSON.stringify({ cid: 'phone-one', command }) }), lan)

    expect((await post({ type: 'next' })).status).toBe(202)
    expect((await post({ type: 'judge', points: 7 })).status).toBe(202)
    expect((await post({ type: 'rm -rf' })).status).toBe(400)

    const { events, reader } = await hostStream
    expect(events.map(item => item.event)).toEqual(['remotes', 'command'])
    await reader.cancel()
  })

  it('reports the jukebox as offline when no window is connected', async () => {
    const hub = getHub()
    const response = await handleRemote(request(`/api/remote/command?t=${hub.token}`, { method: 'POST', body: JSON.stringify({ cid: 'phone-one', command: { type: 'toggle' } }) }), lan)
    expect(response.status).toBe(503)
  })

  it('replays status, state and library to a phone that connects late, then follows updates', async () => {
    const hub = getHub()
    const state = { mode: 'karaoke', karaokeAvailable: true, queue: [], history: [], at: 1 }
    const put = (path: string, body: unknown) => handleRemote(request(`/api/remote/host/${path}`, { method: 'PUT', body: JSON.stringify(body) }), local)
    expect((await put('state', state)).status).toBe(200)
    expect((await put('library', [{ title: 'Song', artist: 'Band', art: 2 }, { nope: true }])).status).toBe(200)

    const phone = await handleRemote(request(`/api/remote/events?t=${hub.token}&cid=phone-two`), lan)
    const { events, reader } = await readEvents(phone, 3)
    expect(events.map(item => item.event)).toEqual(['status', 'state', 'library'])
    expect((events[2].data as { songs: unknown[] }).songs).toHaveLength(1)
    await reader.cancel()
  })

  it('counts distinct phones and disconnects them all when the code is renewed', async () => {
    const hub = getHub()
    const open = (cid: string) => handleRemote(request(`/api/remote/events?t=${hub.token}&cid=${cid}`), lan)
    const first = await open('phone-aaa')
    const second = await open('phone-aaa')
    const third = await open('phone-bbb')
    expect(hub.remoteCount).toBe(2)
    const oldToken = hub.token
    const ended = Promise.all([first, second, third].map(async response => {
      const reader = response.body!.getReader()
      for (;;) if ((await reader.read()).done) return true
    }))
    hub.rotate()
    expect(await ended).toEqual([true, true, true])
    expect(hub.remoteCount).toBe(0)
    expect(hub.token).not.toBe(oldToken)
    expect((await handleRemote(request(`/api/remote/ping?t=${oldToken}`), lan)).status).toBe(401)
  })
})
