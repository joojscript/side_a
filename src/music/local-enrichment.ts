import { ItunesMetadataEnricher } from "./adapters";
import type { LocalMetadata } from "./domain";
import type { CatalogStore, LocalEnrichment } from "./catalog-store";
import { knownArtist } from "./match";
import { MusicBrainzEnricher } from "./remote";

export type LocalLookup = (query: { title: string; artist?: string }) => Promise<LocalEnrichment | undefined>;

const details = (match: LocalMetadata): LocalEnrichment => ({
  artist: match.artist,
  album: match.album,
  year: match.year,
  genre: match.genre,
  duration: match.duration,
  artworkUrl: match.artworkUrl,
});

/**
 * Looks a local song up in the same catalogs used for online songs: iTunes
 * first (cover, genre, year, album), MusicBrainz as a fallback. Resolves with
 * `undefined` when no catalog has a verified match, and *throws* when iTunes
 * cannot answer, so an outage is never recorded as "not found".
 */
export function createCatalogLookup(
  itunes = new ItunesMetadataEnricher(),
  musicBrainz = new MusicBrainzEnricher(),
): LocalLookup {
  return async ({ title, artist }) => {
    const query = { title, artist: knownArtist(artist) };
    const found = await itunes.enrich(query, true);
    if (found) return details(found); // the iTunes preview URL is deliberately dropped: the file is the audio
    try {
      const fallback = await musicBrainz.enrich(query, true);
      return fallback ? details(fallback) : undefined;
    } catch {
      return undefined; // MusicBrainz is a best-effort fallback
    }
  };
}

export type EnrichmentOptions = {
  /** Only these song ids are looked up (files that are actually present). */
  ids: ReadonlySet<string>;
  /** Pause between lookups; iTunes allows roughly 20 requests a minute. */
  intervalMs?: number;
  /** A song with no match is tried again after this long. */
  retryAfterMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  onError?: (error: unknown) => void;
};

export const DEFAULT_RETRY_AFTER_MS = 14 * 24 * 60 * 60 * 1000;
const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

export const pendingCount = (store: CatalogStore, ids: ReadonlySet<string>, retryAfterMs = DEFAULT_RETRY_AFTER_MS, now = Date.now()) =>
  store.pendingLocal(now - retryAfterMs).filter(song => ids.has(song.id)).length;

/**
 * Enriches pending local songs one at a time and saves as it goes, so progress
 * survives a quit. Stops early when a provider fails; those songs stay pending.
 */
export async function enrichLocalSongs(
  store: CatalogStore,
  lookup: LocalLookup,
  { ids, intervalMs = 3200, retryAfterMs = DEFAULT_RETRY_AFTER_MS, now = Date.now, sleep = wait, onError }: EnrichmentOptions,
): Promise<{ processed: number; failed: boolean }> {
  const pending = store.pendingLocal(now() - retryAfterMs).filter(song => ids.has(song.id));
  let processed = 0;
  let failed = false;
  for (const song of pending) {
    try {
      store.applyEnrichment(song.id, await lookup({ title: song.title, artist: song.artist }), now());
      processed += 1;
      if (processed % 5 === 0) await store.save();
    } catch (error) {
      failed = true;
      onError?.(error);
      break;
    }
    await sleep(intervalMs);
  }
  if (processed) await store.save();
  return { processed, failed };
}
