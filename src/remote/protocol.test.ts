import { describe, expect, it } from 'vitest'
import { parseClientId, parseCommand, parseSong, safeArtworkUrl } from './protocol'

describe('parseSong', () => {
  it('keeps the fields a phone may send and bounds them', () => {
    const song = parseSong({ id: 'a', title: '  Let It Be ', artist: 'The Beatles', duration: 243.4, year: 1970, art: 11, extra: 'ignored' })
    expect(song).toEqual({ id: 'a', title: 'Let It Be', artist: 'The Beatles', album: undefined, year: 1970, duration: 243.4, artworkUrl: undefined, art: 7 })
  })

  it('rejects songs without a title and fills a missing artist', () => {
    expect(parseSong({ artist: 'Nobody' })).toBeUndefined()
    expect(parseSong('nope')).toBeUndefined()
    expect(parseSong({ title: 'Untitled' })?.artist).toBe('Unknown artist')
  })

  it('truncates long text and strips control characters', () => {
    const song = parseSong({ title: `x${'y'.repeat(500)}\u0000\n`, artist: 'a\tb' })
    expect(song?.title.length).toBe(200)
    expect(song?.artist).toBe('a b')
  })

  it('only accepts https artwork', () => {
    expect(safeArtworkUrl('https://is1.mzstatic.com/a.jpg')).toBe('https://is1.mzstatic.com/a.jpg')
    expect(safeArtworkUrl('http://example.com/a.jpg')).toBeUndefined()
    expect(safeArtworkUrl('javascript:alert(1)')).toBeUndefined()
    expect(safeArtworkUrl('data:image/svg+xml,<svg onload=alert(1)>')).toBeUndefined()
  })
})

describe('parseCommand', () => {
  it('accepts the simple transport commands', () => {
    for (const type of ['toggle', 'next', 'previous', 'reveal']) expect(parseCommand({ type })).toEqual({ type })
  })

  it('validates queue commands', () => {
    expect(parseCommand({ type: 'enqueue', song: { title: 'A', artist: 'B' } })).toMatchObject({ type: 'enqueue', song: { title: 'A' } })
    expect(parseCommand({ type: 'enqueue', song: {} })).toBeUndefined()
    expect(parseCommand({ type: 'remove', index: 2.9, id: 'x' })).toEqual({ type: 'remove', index: 2, id: 'x' })
    expect(parseCommand({ type: 'remove', index: -1, id: 'x' })).toEqual({ type: 'remove', index: 0, id: 'x' })
    expect(parseCommand({ type: 'remove', index: 1 })).toBeUndefined()
  })

  it('clamps judging scores to 1-10 and rejects non-numbers', () => {
    expect(parseCommand({ type: 'judge', points: 99 })).toEqual({ type: 'judge', points: 10 })
    expect(parseCommand({ type: 'judge', points: 0 })).toEqual({ type: 'judge', points: 1 })
    expect(parseCommand({ type: 'judge', points: '10' })).toBeUndefined()
    expect(parseCommand({ type: 'judge', points: NaN })).toBeUndefined()
  })

  it('rejects unknown commands', () => {
    expect(parseCommand({ type: 'eval', code: '1' })).toBeUndefined()
    expect(parseCommand(null)).toBeUndefined()
  })
})

describe('parseClientId', () => {
  it('accepts short url-safe ids only', () => {
    expect(parseClientId('abc123_-XYZ')).toBe('abc123_-XYZ')
    expect(parseClientId('no')).toBeUndefined()
    expect(parseClientId('has space!!')).toBeUndefined()
    expect(parseClientId(42)).toBeUndefined()
  })
})
