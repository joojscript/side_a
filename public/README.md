# Side A configuration

`config.json` is intentionally **not** loaded by the browser and must not be placed in `public/` or any web-served directory. Web deployments use the built-in defaults.

The Electron app reads `config.json` from its application-data directory at startup and passes the safe UI settings to the renderer. On macOS that file is:

```text
~/Library/Application Support/The Side A/config.json
```

Copy `config.example.json` there, then set `songsDirectory` to an absolute directory and restart the desktop app:

```json
{
  "songsDirectory": "/Users/you/Music",
  "audioDirectory": "/Users/you/Music",
  "locale": "pt-BR"
}
```

The directory is scanned recursively for MP3, WAV, M4A, AAC, Ogg, Opus, WebM, and FLAC files. Local metadata is persisted in the catalog database, while playback remains restricted to files discovered beneath the configured directory.

### Song details for local files

Title and artist come from the file name (`Artist - Title.mp3` works best). In the background the app then looks each song up in the same catalogs used for online songs (iTunes first, MusicBrainz as a fallback) to fill in the cover, album, genre, release year and, when the file name has no artist, the artist. These details are also used for grouping.

- A result is used only when its title (and artist, if known) matches the file, so a vague file name never borrows an unrelated cover. A file named only `Yesterday.mp3` is matched on its title alone and takes the most popular song of that name.
- Details already in the file name are never overwritten; the lookup only fills gaps.
- Lookups are paced (about one every three seconds) and saved as they finish, so a large library fills in over several minutes and survives restarts. Songs with no match are retried after two weeks, and a provider outage never counts as "no match".
- Songs whose files are deleted or moved out of `songsDirectory` are removed from the library on the next launch. If the folder cannot be read at all (for example an unmounted drive), nothing is removed.

## Options

- `appName`: name shown on the cabinet header.
- `model`: model identifier shown in the footer.
- `songsDirectory`: directory recursively scanned for local audio files at startup. Prefer an absolute path.
- `audioDirectory`: retained for configuration compatibility; local playback currently uses files found under `songsDirectory`.
- `locale`: UI language. Supports `en-US` (default), `pt-BR`, and `es-ES`; the alias `es-SP` is also accepted.
- `catalogQueries`: additional catalog search sources. By default these are appended to the built-in source list.
- `replaceCatalogSources`: when `true`, use only `catalogQueries`; when `false` (default), append them to the built-in sources.
- `catalogCacheMinutes`: how long fetched catalog results remain cached (default: `60`).
- `catalogMaxSongs`: maximum number of catalog songs to keep (default: `24`).
- `karaokeEnabled`: enables the karaoke mode and scoreboard.
- `demoPlayback`: enables the keyboard `D` demo-result action in karaoke mode.
- `defaultMode`: `jukebox` or `karaoke` (karaoke falls back to jukebox when disabled).
- `keybindings`: the keyboard keys that drive the cabinet (see below).

### Keybindings

Every action has a default key. List an action under `keybindings` to replace its keys with one key or a list of keys (up to eight); anything you do not list keeps its default, and an empty list (`[]`) turns the action off. The hints, the cabinet menu and the on-screen messages show the keys you chose.

```json
{
  "keybindings": {
    "mode": "m",
    "stop": ["s", "0x1B"],
    "queue": "KeyQ",
    "up": ["w", "ArrowUp"],
    "remove": []
  }
}
```

A key can be written as:

- **Its value**, as in `"k"`, `"Enter"`, `"ArrowUp"` or `"Space"`. Not case-sensitive; `Esc`, `Del`, `Return`, `Up`, `Down`, `Left` and `Right` are accepted as short names.
- **Its physical code**, as in `"KeyK"` or `"Digit1"`, which stays on the same keyboard position whatever the layout.
- **Its key code**, the number browsers report as `keyCode`: hexadecimal in a string (`"0x25"` is the left arrow), a decimal string with two or more digits (`"37"`), or a plain number (`37`). Because `5` alone is a number, write single digits as strings (`"5"` is the key 5).

If you give a key to an action, it is taken away from the default keys of actions you did not list, so a swap such as `{ "stop": "k", "mode": "x" }` works. Giving the same key to two actions you listed runs whichever action applies on the current screen first. Combinations with Ctrl, Alt or Cmd are ignored.

| Action | Default | What it does |
| --- | --- | --- |
| `library`, `queue`, `playing`, `remote`, `scores` | `1` to `5` | Open that screen (`scores` is for karaoke) |
| `back` | `Escape` | Back to the library, or out of the version list |
| `up`, `down` | `ArrowUp`, `ArrowDown` | Browse a list |
| `left`, `right` | `ArrowLeft`, `ArrowRight` | Change the scores scope, or the address on the remote screen |
| `select` | `Enter` | Add the song to the queue, or choose a karaoke version |
| `remove` | `Delete`, `Backspace` | Remove the song from the queue |
| `playPause` | `Space` | Play or pause |
| `stop` | `x` | Stop |
| `group` | `g` | Change how the library is grouped |
| `mode` | `k` | Switch between jukebox and karaoke |
| `versions` | `v` | Pick a karaoke version |
| `demoResult` | `d` | Show a demo result in karaoke (needs `demoPlayback`) |
| `newCode` | `r` | New pairing code on the remote screen |
| `next`, `previous` | media keys | Skip to the next or previous song |

The phone remote's setup text still says to press `4` on the jukebox; it cannot know your keys. How it works inside, and every limitation, is in [`docs/keybindings.md`](../docs/keybindings.md).

The browser preview cannot read arbitrary local files; configured directory scanning is available through the Electron desktop runtime.
