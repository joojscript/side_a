# Side A configuration

`config.json` is intentionally **not** loaded by the browser and must not be placed in `public/` or any web-served directory. Web deployments use the built-in defaults.

For a desktop/native shell, copy the repository-root `config.example.json` to the shell's local application-data directory and have the shell read it before launching the web UI. The shell can pass the parsed object as `window.__SIDE_A_CONFIG__` before the app boots. Do not embed secrets: anything passed to the web UI is visible to the user.

```sh
cp config.example.json config.json
```

## Options

- `appName`: name shown on the cabinet header.
- `model`: model identifier shown in the footer.
- `songsDirectory`: directory where the runtime should look for song metadata (default: `./songs`).
- `audioDirectory`: directory where the runtime should look for audio files (default: `./audio`).
- `catalogQueries`: additional catalog search sources. By default these are appended to the built-in source list.
- `replaceCatalogSources`: when `true`, use only `catalogQueries`; when `false` (default), append them to the built-in sources.
- `catalogCacheMinutes`: how long fetched catalog results remain cached (default: `60`).
- `catalogMaxSongs`: maximum number of catalog songs to keep (default: `24`).
- `karaokeEnabled`: enables the karaoke mode and scoreboard.
- `demoPlayback`: enables the keyboard `D` demo-result action in karaoke mode.
- `defaultMode`: `jukebox` or `karaoke` (karaoke falls back to jukebox when disabled).

The directory settings are exposed now so the same configuration file can be used by the native/runtime song loader when it is connected. The browser preview does not read local files directly; it continues to use the sample catalog.
