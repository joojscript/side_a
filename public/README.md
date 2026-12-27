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

The browser preview cannot read arbitrary local files; configured directory scanning is available through the Electron desktop runtime.
