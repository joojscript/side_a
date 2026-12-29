import type { Translate } from '../i18n'

/** Everything the cabinet can do from the keyboard. */
export const keyActions = [
  'library', 'queue', 'playing', 'remote', 'scores', 'back',
  'up', 'down', 'left', 'right', 'select', 'remove',
  'playPause', 'stop', 'group', 'mode', 'versions', 'demoResult', 'newCode',
  'next', 'previous',
] as const
export type KeyAction = typeof keyActions[number]

/**
 * One key, as written in `config.json`. A string is read like this:
 * - `"0x25"` (or a bare number such as `37`, or `"37"`): a key code, the number a browser reports as `keyCode`.
 * - anything else: the key's value (`"k"`, `"Enter"`, `"ArrowUp"`, `"Space"`) or its physical code (`"KeyK"`, `"Digit1"`),
 *   whichever the keyboard event reports. Names are not case-sensitive, and `Esc`, `Del`, `Return`, `Up`, `Down`, `Left`
 *   and `Right` are accepted for the long names.
 * A single digit is always a key value (`"5"` is the key 5), never a key code.
 */
export type KeySpec = string | number
export type KeybindingsInput = Partial<Record<KeyAction, KeySpec | KeySpec[]>>

/** A parsed key: a lower-case name matched against the event's key value and physical code, or a numeric key code. */
export type KeyMatcher = { name: string } | { keyCode: number }
export type KeyBindings = Record<KeyAction, KeyMatcher[]>
export type KeyEventLike = { key?: string; code?: string; keyCode?: number; which?: number }

export const maxKeysPerAction = 8

const defaultSpecs: Record<KeyAction, string[]> = {
  library: ['1'], queue: ['2'], playing: ['3'], remote: ['4'], scores: ['5'], back: ['Escape'],
  up: ['ArrowUp'], down: ['ArrowDown'], left: ['ArrowLeft'], right: ['ArrowRight'],
  select: ['Enter'], remove: ['Delete', 'Backspace'],
  playPause: ['Space'], stop: ['x'], group: ['g'], mode: ['k'], versions: ['v'], demoResult: ['d'], newCode: ['r'],
  next: ['MediaTrackNext', 'MediaNextTrack'], previous: ['MediaTrackPrevious', 'MediaPreviousTrack'],
}

const aliases = new Map([
  [' ', 'space'], ['spacebar', 'space'], ['esc', 'escape'], ['del', 'delete'], ['return', 'enter'],
  ['up', 'arrowup'], ['down', 'arrowdown'], ['left', 'arrowleft'], ['right', 'arrowright'],
])
const canonical = (name: string) => aliases.get(name) ?? name

const hexKeyCode = /^0x([0-9a-f]{1,4})$/i
const decimalKeyCode = /^\d{2,}$/

/** Reads one entry of `config.json`; undefined when it is not a usable key. */
export function parseKeySpec(spec: unknown): KeyMatcher | undefined {
  if (typeof spec === 'number') return Number.isInteger(spec) && spec > 0 && spec <= 0xffff ? { keyCode: spec } : undefined
  if (typeof spec !== 'string') return undefined
  const text = spec === ' ' ? spec : spec.trim()
  if (!text) return undefined
  const hex = hexKeyCode.exec(text)
  if (hex) return { keyCode: parseInt(hex[1], 16) }
  // No key is named like a number, so these can only be typos of a key code.
  if (/^0x/i.test(text)) return undefined
  if (decimalKeyCode.test(text)) return parseKeySpec(Number(text))
  const name = text.toLowerCase()
  return { name: canonical(name) }
}

const sameKey = (a: KeyMatcher, b: KeyMatcher) => JSON.stringify(a) === JSON.stringify(b)

const compile = (specs: Record<KeyAction, readonly unknown[]>): KeyBindings =>
  Object.fromEntries(keyActions.map(action => [action, specs[action].flatMap(spec => parseKeySpec(spec) ?? [])])) as KeyBindings

export const defaultKeybindings: KeyBindings = compile(defaultSpecs)

/**
 * The key map for a `keybindings` object from `config.json`. An action that is listed replaces its default keys
 * (an empty list turns the action off, and a list with nothing usable keeps the defaults). Keys that are not named
 * are untouched, except that a default key is dropped from an action the person did not list when they gave the
 * same key to another action.
 */
export function normalizeKeybindings(value: unknown): KeyBindings {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return defaultKeybindings
  const input = value as Record<string, unknown>
  const chosen: Partial<KeyBindings> = {}
  for (const action of keyActions) {
    if (!Object.prototype.hasOwnProperty.call(input, action)) continue
    const raw = input[action]
    const list = Array.isArray(raw) ? raw : [raw]
    const parsed = list.slice(0, maxKeysPerAction).flatMap(spec => parseKeySpec(spec) ?? [])
    if (parsed.length || (Array.isArray(raw) && raw.length === 0)) chosen[action] = parsed
  }
  const taken = Object.values(chosen).flat()
  return Object.fromEntries(keyActions.map(action => [
    action,
    chosen[action] ?? defaultKeybindings[action].filter(key => !taken.some(other => sameKey(key, other))),
  ])) as KeyBindings
}

const eventName = (value: string | undefined) => {
  return canonical((value ?? '').toLowerCase())
}

/** Whether a keyboard event is one of `keys`: by key value, by physical code, or by numeric key code. */
export function keyMatches(event: KeyEventLike, keys: readonly KeyMatcher[]): boolean {
  if (!keys.length) return false
  const key = eventName(event.key)
  const code = eventName(event.code)
  const keyCode = event.keyCode || event.which || 0
  return keys.some(matcher => 'keyCode' in matcher
    ? keyCode === matcher.keyCode
    : (key !== '' && key === matcher.name) || (code !== '' && code === matcher.name))
}

const namedKeys = new Map([
  ['space', 'Space'], ['enter', '↵'], ['numpadenter', '↵'], ['escape', 'Esc'], ['delete', 'Del'], ['backspace', '⌫'], ['tab', 'Tab'],
  ['arrowup', '↑'], ['arrowdown', '↓'], ['arrowleft', '←'], ['arrowright', '→'],
  ['mediatracknext', '⏭'], ['medianexttrack', '⏭'], ['mediatrackprevious', '⏮'], ['mediaprevioustrack', '⏮'],
])

const namedKeyCodes = new Map([
  [8, '⌫'], [9, 'Tab'], [13, '↵'], [27, 'Esc'], [32, 'Space'], [37, '←'], [38, '↑'], [39, '→'], [40, '↓'], [46, 'Del'],
])

/** The short text printed on the cabinet for a key (keyboard symbols are not translated). */
export function keyLabel(matcher: KeyMatcher): string {
  if ('keyCode' in matcher) {
    const code = matcher.keyCode
    const named = namedKeyCodes.get(code)
    if (named) return named
    if ((code >= 48 && code <= 57) || (code >= 65 && code <= 90)) return String.fromCharCode(code)
    if (code >= 112 && code <= 123) return `F${code - 111}`
    return `0x${code.toString(16).toUpperCase()}`
  }
  const name = matcher.name
  const named = namedKeys.get(name)
  if (named) return named
  const physical = /^(?:key|digit)(.)$/.exec(name)
  if (physical) return physical[1].toUpperCase()
  if (/^f\d{1,2}$/.test(name)) return name.toUpperCase()
  return name.length <= 1 ? name.toUpperCase() : name[0].toUpperCase() + name.slice(1)
}

/** The label of the first key an action has, or nothing when it has none. */
export const actionLabel = (bindings: KeyBindings, action: KeyAction): string | undefined => {
  const first = bindings[action][0]
  return first ? keyLabel(first) : undefined
}

/** A key named inside a sentence ("Press Space to play"): Space and Enter are written out in the person's language. */
export function actionWord(bindings: KeyBindings, action: KeyAction, t: Translate): string {
  const first = bindings[action][0] ?? defaultKeybindings[action][0]
  if ('name' in first && first.name === 'space') return t('key.space')
  if ('name' in first && first.name === 'enter') return t('key.enter')
  if ('keyCode' in first && first.keyCode === 32) return t('key.space')
  if ('keyCode' in first && first.keyCode === 13) return t('key.enter')
  return keyLabel(first)
}
