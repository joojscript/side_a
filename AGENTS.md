# The Side A

Desktop jukebox application built with Astro, TypeScript, and Tailwind CSS, packaged with Tauri.

## Development

Run `pnpm dev` for the Astro development server. Run `pnpm build` to produce the standalone Node server in `dist/server`. Run `pnpm desktop:run` to build, assemble the desktop resources for this machine and launch the Tauri shell; `pnpm desktop:build` makes the installer. Desktop builds need Rust.

## Architecture

- `src/pages/index.astro` renders the jukebox shell.
- `src/pages/api/catalog.ts` is the server route for remote catalog searches.
- `src/music/catalog-server.ts` calls iTunes and MusicBrainz from the Node runtime.
- `src/music/catalog.ts` is the browser client for the catalog route.
- `src/music/karaoke-eligibility.ts` decides which online songs appear in the karaoke list: those with timed lyrics on LRCLIB, checked in the background and stored in the catalog database.
- `src/music/karaoke-server.ts` prepares a song's karaoke track (`/api/karaoke`, polled by the cabinet; files served by `/api/karaoke-media`). It tries, in order: a YouTube karaoke video (`karaoke-search.ts` scores the search results), a YouTube instrumental of the same length plus timed lyrics, then vocals removed from the song itself with Demucs (`karaoke-separate.ts`, only when `demucs` and `ffmpeg` are installed; `SIDE_A_DEMUCS` and `SIDE_A_DEMUCS_DEVICE` configure it).
- `src/music/karaoke-search.ts` also rules out piano, jazz, acoustic and other re-arranged karaoke (and transposed keys), and lists every version found. Press `V` on a karaoke song to pick one; the pick is stored in `.data/karaoke-choices.json` (`/api/karaoke-versions`, `/api/karaoke-choice`).
- `src/jukebox/scoring.ts` grades singing from pitch frames (pure functions: held notes against the singer's own tuning, line entrances, lyric coverage). `src/jukebox/audio-engine.ts` captures the microphones: each singer in `singers` in `config.json` is a channel of an input device, so several people can be graded separately. Timed lyrics are only used when they line up with the track (`lyricsFitTrack`).
- `src/jukebox/keybindings.ts` turns the `keybindings` setting of `config.json` into key matchers (a key value or physical code by name, or a numeric key code such as `"0x25"`) and labels them for the hints. The `keydown` handler in `player.ts` asks `is(action)` instead of comparing keys, so a new shortcut means a new entry in `keyActions` and `defaultSpecs`, plus a row in the keybindings table in `public/README.md`. Prose that names a key takes it as `{key}`.
- `src-tauri/` is the desktop shell (Rust, Tauri 2). `src/main.rs` starts the bundled Node server, injects `window.__SIDE_A_CONFIG__` from `config.json` in the user's data folder, and shows the app from `http://127.0.0.1:4321` in a webview (a wordless splash page in `ui/` covers the start-up). The server exits when the app does (`server-preload.mjs`).

## Releases

`.github/workflows/release.yml` runs the tests on every push to `main`, then builds the desktop app and publishes a GitHub release `v<major>.<minor>.<run number>` (major and minor from `package.json`). Builds: Windows x64 and ia32, Linux x64, arm64, armv7l and i686, macOS x64 and arm64. macOS has no 32-bit builds on any framework, so there are none.

- The app is a webview around a local Node server, so each build bundles a Node runtime and yt-dlp for its own target. `scripts/prepare-desktop.mjs --target <rust triple>` puts the server (`dist/server`), its browser assets (`dist/client`), Node and yt-dlp in `src-tauri/resources` (downloads are checksum-verified). Run `pnpm build` first.
- Node.js publishes no 32-bit x86 Linux builds past 20.x, so the i686 build runs Node 20 (Astro 5 supports it), and yt-dlp has no standalone 32-bit x86 binary, so that build ships its Python zipapp and needs `python3` installed.
- `astro.config.mjs` bundles the server's dependencies on build, except `sql.js`, so the shipped server needs no `node_modules`. A new server dependency that cannot be bundled must be shipped by `prepare-desktop.mjs` too.
- Linux is cross-compiled from x86-64 in a Debian 12 container by `scripts/build-linux.sh <x64|arm64|armv7l|i686> [debug]` (needs Docker), producing a `.deb` and a relocatable `.tar.gz`. Debian 12 is used because it packages the WebKitGTK 4.1 development files for i386, which Ubuntu does not.
- x64 and i686 also get an `.AppImage` (WebKitGTK, GTK and GStreamer bundled, for machines where those packages are missing, too old or not packaged, as on old 32-bit systems). linuxdeploy must run the binaries it bundles, so arm64 and armv7l cannot get one from this x86-64 host. `leave_appimage_environment` in `main.rs` keeps the AppImage's library paths away from the server and the tools it runs.
- Linux microphone access (karaoke grading) depends on WebKitGTK's media stream support; `allow_microphone` in `main.rs` enables it.
- Builds are unsigned and there is no auto-update: macOS and Windows will warn on first launch.
- User data (`config.json`, catalog, caches, `server.log`) lives in the `The Side A` folder of the OS config directory, the same place the old Electron app used.

## Internationalization

The UI supports `en-US` (default), `pt-BR`, and `es-ES` (`es-SP` is accepted as an alias). The locale is set by `locale` in `config.json` and normalized in `src/i18n.ts`.

**Every user-facing string must go through `t()` from `src/i18n.ts`, and every new key must be translated in all three locales in the same change.** This covers the cabinet (`src/jukebox/`), the phone remote (`src/remote/client.ts`, `src/pages/remote.astro`), announcements, `aria-label`s, and empty/error states. `src/i18n.test.ts` fails if `pt-BR` or `es-ES` lacks a key or changes its `{placeholders}`. Do not translate song data, provider names, the app name, or keyboard symbols.

## Styling

Global styles are in `src/index.css`; Tailwind CSS v4 is enabled through the Vite plugin.
