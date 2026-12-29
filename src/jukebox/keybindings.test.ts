import { describe, expect, it } from 'vitest'
import { createTranslator } from '../i18n'
import { actionLabel, actionWord, defaultKeybindings, keyActions, keyLabel, keyMatches, normalizeKeybindings, parseKeySpec } from './keybindings'

const press = (key: string, code = '', keyCode = 0) => ({ key, code, keyCode })

describe('parseKeySpec', () => {
  it('reads key values, physical codes and aliases as names', () => {
    expect(parseKeySpec('k')).toEqual({ name: 'k' })
    expect(parseKeySpec(' K ')).toEqual({ name: 'k' })
    expect(parseKeySpec('KeyK')).toEqual({ name: 'keyk' })
    expect(parseKeySpec('Esc')).toEqual({ name: 'escape' })
    expect(parseKeySpec('Space')).toEqual({ name: 'space' })
    expect(parseKeySpec(' ')).toEqual({ name: 'space' })
    expect(parseKeySpec('Up')).toEqual({ name: 'arrowup' })
    expect(parseKeySpec('5')).toEqual({ name: '5' })
  })

  it('reads hexadecimal strings, decimal strings and numbers as key codes', () => {
    expect(parseKeySpec('0x25')).toEqual({ keyCode: 37 })
    expect(parseKeySpec('0X1b')).toEqual({ keyCode: 27 })
    expect(parseKeySpec('37')).toEqual({ keyCode: 37 })
    expect(parseKeySpec(37)).toEqual({ keyCode: 37 })
  })

  it('rejects anything that is not a key', () => {
    for (const bad of ['', '   ', '0x', '0xzz', '0x12345', '99999', 0, -1, 1.5, 70000, null, undefined, {}, [], true]) expect(parseKeySpec(bad)).toBeUndefined()
  })
})

describe('keyMatches', () => {
  it('matches the key value regardless of case', () => {
    const keys = [parseKeySpec('k')!]
    expect(keyMatches(press('k'), keys)).toBe(true)
    expect(keyMatches(press('K'), keys)).toBe(true)
    expect(keyMatches(press('j'), keys)).toBe(false)
  })

  it('matches the physical code, which does not change with the keyboard layout', () => {
    const keys = [parseKeySpec('KeyQ')!]
    expect(keyMatches(press('a', 'KeyQ'), keys)).toBe(true)
    expect(keyMatches(press('q', 'KeyA'), keys)).toBe(false)
  })

  it('matches a numeric key code written as hex, decimal or a number', () => {
    for (const spec of ['0x25', '37', 37]) {
      const keys = [parseKeySpec(spec)!]
      expect(keyMatches(press('ArrowLeft', 'ArrowLeft', 37), keys)).toBe(true)
      expect(keyMatches(press('ArrowRight', 'ArrowRight', 39), keys)).toBe(false)
    }
    expect(keyMatches({ key: 'ArrowLeft', which: 37 }, [{ keyCode: 37 }])).toBe(true)
  })

  it('matches the space bar however the browser names it', () => {
    const keys = defaultKeybindings.playPause
    expect(keyMatches(press(' ', 'Space'), keys)).toBe(true)
    expect(keyMatches(press(' '), keys)).toBe(true)
    expect(keyMatches(press('Spacebar'), keys)).toBe(true)
  })

  it('never matches without bindings or without key information', () => {
    expect(keyMatches(press('k'), [])).toBe(false)
    expect(keyMatches({}, [{ name: 'k' }, { keyCode: 37 }])).toBe(false)
  })
})

describe('normalizeKeybindings', () => {
  it('has the original keys by default', () => {
    expect(normalizeKeybindings(undefined)).toEqual(defaultKeybindings)
    expect(normalizeKeybindings('nope')).toEqual(defaultKeybindings)
    expect(normalizeKeybindings([])).toEqual(defaultKeybindings)
    expect(Object.keys(defaultKeybindings)).toEqual([...keyActions])
    expect(keyMatches(press('Delete'), defaultKeybindings.remove)).toBe(true)
    expect(keyMatches(press('Backspace'), defaultKeybindings.remove)).toBe(true)
    expect(keyMatches(press('MediaTrackNext'), defaultKeybindings.next)).toBe(true)
  })

  it('replaces the keys of the actions that are listed, with one key or several', () => {
    const keys = normalizeKeybindings({ mode: 'm', stop: ['s', '0x53', 83] })
    expect(keys.mode).toEqual([{ name: 'm' }])
    expect(keys.stop).toEqual([{ name: 's' }, { keyCode: 83 }, { keyCode: 83 }])
    expect(keys.group).toEqual(defaultKeybindings.group)
  })

  it('keeps the defaults when nothing usable is given, and turns an action off with an empty list', () => {
    const keys = normalizeKeybindings({ mode: ['', null, {}], group: '', stop: [], bogusAction: 'z', constructor: 'z' })
    expect(keys.mode).toEqual(defaultKeybindings.mode)
    expect(keys.group).toEqual(defaultKeybindings.group)
    expect(keys.stop).toEqual([])
    expect(keys).not.toHaveProperty('bogusAction')
  })

  it('ignores unusable entries in a list and caps its length', () => {
    expect(normalizeKeybindings({ mode: ['', 'm'] }).mode).toEqual([{ name: 'm' }])
    expect(normalizeKeybindings({ mode: Array.from({ length: 20 }, (_, i) => String.fromCharCode(97 + i)) }).mode).toHaveLength(8)
  })

  it('takes a key away from the actions that were not listed when it is given to another action', () => {
    const keys = normalizeKeybindings({ stop: 'k' })
    expect(keys.stop).toEqual([{ name: 'k' }])
    expect(keys.mode).toEqual([])
    expect(keys.group).toEqual(defaultKeybindings.group)
    // Swapping two keys leaves both actions with exactly what was asked for.
    const swapped = normalizeKeybindings({ stop: 'k', mode: 'x' })
    expect(swapped.stop).toEqual([{ name: 'k' }])
    expect(swapped.mode).toEqual([{ name: 'x' }])
  })
})

describe('labels', () => {
  it('prints the default keys the way the cabinet always has', () => {
    const labels = Object.fromEntries(keyActions.map(action => [action, actionLabel(defaultKeybindings, action)]))
    expect(labels).toMatchObject({
      library: '1', scores: '5', back: 'Esc', up: '↑', down: '↓', left: '←', right: '→', select: '↵', remove: 'Del',
      playPause: 'Space', stop: 'X', group: 'G', mode: 'K', versions: 'V', demoResult: 'D', newCode: 'R',
    })
  })

  it('labels physical codes, key codes and unusual keys', () => {
    expect(keyLabel(parseKeySpec('KeyQ')!)).toBe('Q')
    expect(keyLabel(parseKeySpec('Digit7')!)).toBe('7')
    expect(keyLabel(parseKeySpec('f5')!)).toBe('F5')
    expect(keyLabel(parseKeySpec('Tab')!)).toBe('Tab')
    expect(keyLabel(parseKeySpec('constructor')!)).toBe('Constructor')
    expect(keyLabel(parseKeySpec('0x25')!)).toBe('←')
    expect(keyLabel(parseKeySpec('0x4B')!)).toBe('K')
    expect(keyLabel(parseKeySpec('0x70')!)).toBe('F1')
    expect(keyLabel(parseKeySpec('0xC0')!)).toBe('0xC0')
  })

  it('writes Space and Enter out in the language of the sentence', () => {
    const pt = createTranslator('pt-BR').t
    expect(actionWord(defaultKeybindings, 'playPause', pt)).toBe('Espaço')
    expect(actionWord(defaultKeybindings, 'select', createTranslator('es-ES').t)).toBe('Enter')
    expect(actionWord(normalizeKeybindings({ playPause: 'p' }), 'playPause', pt)).toBe('P')
    expect(actionWord(normalizeKeybindings({ playPause: '0x20' }), 'playPause', pt)).toBe('Espaço')
    expect(actionWord(normalizeKeybindings({ playPause: [] }), 'playPause', pt)).toBe('Espaço')
  })
})
