# The Side A

Desktop jukebox application built with Astro, TypeScript, and Tailwind CSS.

## Development

Run `pnpm dev` for the Astro development server. Run `pnpm build` to produce the standalone Node server and copy the web app into the Electron project. Run `pnpm desktop:run` to build and launch the desktop shell.

## Architecture

- `src/pages/index.astro` renders the jukebox shell.
- `src/pages/api/catalog.ts` is the server route for remote catalog searches.
- `src/music/catalog-server.ts` calls iTunes and MusicBrainz from the Node runtime.
- `src/music/catalog.ts` is the browser client for the catalog route.
- `electron/` contains the Capacitor Electron desktop project.

## Styling

Global styles are in `src/index.css`; Tailwind CSS v4 is enabled through the Vite plugin.
