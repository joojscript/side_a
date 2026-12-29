# The Side A

Desktop jukebox application built with Astro, TypeScript, and Tailwind CSS.

## Development

Run `pnpm dev` for the Astro development server. Run `pnpm build` to produce the standalone Node server and copy the web app into the Electron project. Run `pnpm desktop:run` to build and launch the desktop shell.

## Architecture

- `src/pages/index.astro` renders the jukebox shell.
- `src/pages/api/catalog.ts` is the server route for remote catalog searches.
- `src/music/catalog-server.ts` calls iTunes and MusicBrainz from the Node runtime.
- `src/music/catalog.ts` is the browser client for the catalog route.
- `src/music/karaoke-eligibility.ts` decides which online songs appear in the karaoke list: those with timed lyrics on LRCLIB, checked in the background and stored in the catalog database.
- `src/music/karaoke-server.ts` prepares a song's karaoke track (`/api/karaoke`, polled by the cabinet; files served by `/api/karaoke-media`). It tries, in order: a YouTube karaoke video (`karaoke-search.ts` scores the search results), a YouTube instrumental of the same length plus timed lyrics, then vocals removed from the song itself with Demucs (`karaoke-separate.ts`, only when `demucs` and `ffmpeg` are installed; `SIDE_A_DEMUCS` and `SIDE_A_DEMUCS_DEVICE` configure it).
- `src/music/karaoke-search.ts` also rules out piano, jazz, acoustic and other re-arranged karaoke (and transposed keys), and lists every version found. Press `V` on a karaoke song to pick one; the pick is stored in `.data/karaoke-choices.json` (`/api/karaoke-versions`, `/api/karaoke-choice`).
- `src/jukebox/scoring.ts` grades singing from pitch frames (pure functions: held notes against the singer's own tuning, line entrances, lyric coverage). `src/jukebox/audio-engine.ts` captures the microphones: each singer in `singers` in `config.json` is a channel of an input device, so several people can be graded separately. Timed lyrics are only used when they line up with the track (`lyricsFitTrack`).
- `electron/` contains the Capacitor Electron desktop project.

## Internationalization

The UI supports `en-US` (default), `pt-BR`, and `es-ES` (`es-SP` is accepted as an alias). The locale is set by `locale` in `config.json` and normalized in `src/i18n.ts`.

**Every user-facing string must go through `t()` from `src/i18n.ts`, and every new key must be translated in all three locales in the same change.** This covers the cabinet (`src/jukebox/`), the phone remote (`src/remote/client.ts`, `src/pages/remote.astro`), announcements, `aria-label`s, and empty/error states. `src/i18n.test.ts` fails if `pt-BR` or `es-ES` lacks a key or changes its `{placeholders}`. Do not translate song data, provider names, the app name, or keyboard symbols.

## Styling

Global styles are in `src/index.css`; Tailwind CSS v4 is enabled through the Vite plugin.
