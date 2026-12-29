# Keybindings

The cabinet's keyboard shortcuts can be changed with the `keybindings` setting in `config.json`. This document covers how a person uses it, how it works inside, and where it stops working. The short user guide, with the table of actions and their defaults, is in [`public/README.md`](../public/README.md#keybindings).

## Using it

`keybindings` is an object whose names are *actions* (`mode`, `stop`, `playPause`…) and whose values are one key or a list of keys:

```json
{
  "keybindings": {
    "mode": "m",
    "stop": ["s", "0x1B"],
    "queue": "KeyQ",
    "remove": []
  }
}
```

- An action that is listed **replaces** its default keys. An action that is not listed keeps them.
- At most **8** keys per action are read; the rest are ignored.
- `[]` turns an action off. Its hint disappears from the screen too.
- A value with nothing usable (`""`, `null`, `{}`, a list of only such things) is ignored, and the action keeps its defaults.
- Action names that do not exist are ignored without a message.
- `config.json` is read when the app starts, so the app has to be restarted after editing it.

### Ways to write a key

| You write | It is read as | Matches |
| --- | --- | --- |
| `"k"`, `"Enter"`, `"ArrowUp"`, `"Space"` | a name | the key's *value* (`event.key`) |
| `"KeyK"`, `"Digit1"`, `"Numpad1"` | a name | the key's *physical code* (`event.code`) |
| `"0x25"`, `"0X1b"` | hexadecimal key code | `event.keyCode` (or `which`) equal to 37, 27 |
| `"37"` (two or more digits) | decimal key code | `event.keyCode` equal to 37 |
| `37` (a JSON number) | decimal key code | `event.keyCode` equal to 37 |
| `"5"` (one digit) | a name | the key whose value is `5`, **not** key code 5 |

Names are not case-sensitive. These short names are accepted: `Esc` → `Escape`, `Del` → `Delete`, `Return` → `Enter`, `Up`/`Down`/`Left`/`Right` → the arrow keys, and `Space`, `Spacebar` or a lone space → the space bar.

## How it works inside

### Data flow

```
config.json  ──(Tauri, src-tauri/src/main.rs)──►  window.__SIDE_A_CONFIG__
                                                        │
                                    loadConfig() / mergeConfig()   src/jukebox/config.ts
                                                        │  normalizeKeybindings()
                                                        ▼
                                         SideAConfig.keybindings   (parsed matchers)
                                          │                            │
                        keydown handler: is(action)           hints(), menu(), cabinet()
                          src/jukebox/player.ts                 src/jukebox/display.ts
```

Tauri injects the whole `config.json`, so the Rust side knows nothing about keybindings. A web build (`pnpm dev` in a browser) has no injected config and uses the defaults.

### `src/jukebox/keybindings.ts`

- **`keyActions` / `defaultSpecs`**: the 21 actions and their default keys, written the same way a person writes them in `config.json`. Adding a shortcut means adding an entry to both, a row in the table in `public/README.md`, and a call to `is('<action>')` in the handler.
- **`parseKeySpec(spec)`** turns one entry into a *matcher*, either `{ name }` or `{ keyCode }`:
  1. A number is a key code if it is an integer from 1 to 65535.
  2. A string is trimmed (a single space is kept), and an empty string is rejected.
  3. `/^0x[0-9a-f]{1,4}$/i` is a hexadecimal key code.
  4. Any other string starting with `0x` is rejected. No key is named like that, so it can only be a typo.
  5. `/^\d{2,}$/` is a decimal key code, and is rejected above 65535. A single digit is not matched, so it stays a key value.
  6. Anything else is a name: lower-cased, and mapped through the alias table.
- **`normalizeKeybindings(value)`** builds the full map:
  1. If the value is not a plain object, it returns the defaults.
  2. For each *listed* action, it parses up to 8 entries. A non-empty result replaces the defaults. An explicitly empty array is kept as an empty list (action off). A result with nothing usable is dropped, so the defaults stay.
  3. For each action that is *not* listed, it removes any default key that is structurally identical to a key given to another action. This is what makes a swap work and stops `stop: "k"` from being shadowed by the default `mode` key.
- **`keyMatches(event, matchers)`**: true if any matcher fits the event. A `{ name }` matcher compares against the lower-cased, alias-resolved `event.key` and `event.code`. A `{ keyCode }` matcher compares against `event.keyCode || event.which`. An empty matcher list never matches.
- **Labels:** `keyLabel` gives the short text printed on the cabinet (`↵`, `Esc`, `Del`, `↑`, `K`, `F5`, or `0xC0` for an unknown key code). `actionLabel` is the label of an action's *first* key. `actionWord` is the same but writes Space and Enter out in the person's language, for use in sentences.

Matchers are plain data, so a parsed config can be compared in tests and serialised. `SideAConfig.keybindings` holds matchers, not the raw file values.

### The key handler (`player.ts`)

```ts
const is = (action: KeyAction) => keyMatches(event, config.keybindings[action])
if (!keyActions.some(is)) return   // not one of our keys: leave the browser alone
event.preventDefault()
```

The handler keeps the same `if / else if` chain as before, with `key === 'g'` replaced by `is('group')` and so on. Two behaviours are unchanged:

- Events with Alt, Ctrl or Cmd held, and events during IME composition, are ignored. Shift is not ignored.
- Held-key repeat is only accepted for the four arrow actions (`up`, `down`, `left`, `right`), whatever keys they are bound to.

Because several actions apply on only some screens (`select` adds to the queue in the library but chooses a version in the version list; `back` leaves the version list or goes to the library), one key can legitimately appear under actions that never compete. When two actions *do* compete for a key, the first one in the chain wins.

### On-screen text

- `hints()`, `menu()` and the mode-switch hint in `cabinet()` print the first key of each action. `up`/`down` and `left`/`right` are printed together (`↑ ↓`), and an action with no key is left out.
- Six sentences that named Space or Enter (`queue.emptyBody`, `queue.emptyPreviewBody`, `status.preparing`, `status.readySong`, `status.startFailed`, `status.tryAgain`) now use a `{key}` placeholder in all three locales. Space and Enter are translated (`key.space`, `key.enter`); every other key prints as its label, since keyboard symbols are not translated.
- Key text placed into `innerHTML` is HTML-escaped.

## Limitations

1. **The phone remote's setup text is fixed.** `remoteClient.scanBody` still says to press `4` on the jukebox. The phone page does not receive the cabinet's configuration, so it cannot know the real key.
2. **Restart required.** The file is read at start-up; there is no reload and no settings screen.
3. **Mistakes are silent.** Unknown action names, unusable keys and over-long lists are dropped with no message, in the screen or the log. The only visible sign is that the hint still shows the default key.
4. **Key values depend on the keyboard layout.** `"1"` matches the character `1`; on a French AZERTY layout, that needs Shift, and Shift+key gives a different value. Use the physical code (`"Digit1"`) when the position matters more than the character.
5. **Key codes are deprecated and uneven.** `keyCode` is deprecated in browsers, although every webview Tauri uses still reports it. The codes for punctuation keys differ between browsers, and the numpad digits are 96–105, so prefer names for those. If `keyCode` ever disappears, key-code entries will stop matching while names keep working.
6. **A single digit is never a key code**, and a bare JSON number always is. `"library": 1` means key code 1, which no keyboard sends. Write digit keys as strings.
7. **Modifier combinations cannot be bound.** Anything with Alt, Ctrl or Cmd is ignored, and there is no syntax for "Shift+K".
8. **Conflicts are only partly resolved.** Duplicates are removed only when a listed action takes a default key from an unlisted action, and only when the two matchers are exactly alike. `"k"` and `"KeyK"` are different matchers, so binding `stop: "KeyK"` leaves the default `mode: k` in place, and `mode` wins because it comes first. Two listed actions sharing a key are not checked.
9. **Only the first key is shown.** An action with several keys prints the first one in its hint and menu.
10. **Turning off an action turns off its hint,** and the `{key}` sentences fall back to the default key's label.
11. **Some keys cannot be bound.** The operating system or webview may take them first (media keys on some platforms, `F11`, `F12`, Cmd+Q). The cabinet also calls `preventDefault()` on every key it uses, so binding `Tab` or `F5` removes their normal behaviour.
12. **The phone remote does not use these settings.** It is a touch interface and has no keyboard shortcuts.

## Tests

- `src/jukebox/keybindings.test.ts`: parsing (names, aliases, hex, decimal, numbers, rejections), matching (value, physical code, key code, space bar), replacement, disabling, the swap rule, the 8-key cap, and labels.
- `src/jukebox/config.test.ts`: `keybindings` is parsed by `loadConfig` and falls back to the defaults.
- `src/jukebox/display.test.ts`: configured keys appear in the hints, the menu, the mode switch and the `{key}` sentences.
- `src/i18n.test.ts` checks that the new keys and `{key}` placeholders exist in all three locales.
