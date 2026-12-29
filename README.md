<p align="center">
  <img src="src-tauri/icons/icon.png" alt="The Side A app icon" width="128" height="128">
</p>

<h1 align="center">The Side A</h1>

<p align="center">A desktop jukebox with karaoke, built with Astro, TypeScript and Tailwind CSS, and packaged with Tauri.</p>

<p align="center">
  <img src="docs/screenshot.png" alt="The Side A jukebox cabinet showing the music library, the play queue and the cabinet menu" width="900">
</p>

## Features

- A jukebox cabinet for your own music folder and for online songs found through iTunes and MusicBrainz.
- Karaoke mode: songs with timed lyrics, a karaoke track found for each song, and singing graded from the microphone (several singers can be graded separately).
- A phone remote over your local network: pair by scanning a QR code, then queue songs, control playback, follow the lyrics and vote as a judge in karaoke.
- English (`en-US`), Brazilian Portuguese (`pt-BR`) and Spanish (`es-ES`).
- Builds for Windows, macOS and Linux (see [Releases](../../releases)).

## Development

Desktop builds need [Rust](https://rustup.rs). Everything else needs Node.js and pnpm (see `.mise.toml` for the versions).

```bash
pnpm install
pnpm dev            # Astro development server
pnpm test           # run the tests
pnpm build          # standalone Node server in dist/server
pnpm desktop:run    # build, assemble the desktop resources and launch the Tauri shell
pnpm desktop:build  # build the installer
```

Settings live in a `config.json` in the app's data folder. See [`public/README.md`](public/README.md) and [`config.example.json`](config.example.json). `AGENTS.md` describes the architecture and the release process.

## Important: online playback and downloads

To play online songs and to build karaoke tracks, The Side A uses the bundled [yt-dlp](https://github.com/yt-dlp/yt-dlp) to fetch audio and video from YouTube on demand, and caches them on your machine. This project does not host or distribute any music or video.

Downloading or copying content from YouTube may violate its Terms of Service, and playing or copying copyrighted recordings may be restricted by copyright law where you live. You are responsible for how you use this software. Use it only with content you have the right to use, and comply with the terms of the services it connects to.

## License

[MIT](LICENSE) © 2026 João Augusto Perin
