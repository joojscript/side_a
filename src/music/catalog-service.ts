import { join } from "node:path";
import { fetchCatalogFromProviders, effectiveCatalogQueries, type ServerCatalogConfig } from "./catalog-server";
import { openCatalogStore, type CatalogStore } from "./catalog-store";
import type { Song } from "./domain";
import { pendingKaraokeCount, scanKaraokeEligibility } from "./karaoke-eligibility";
import { createCatalogLookup, enrichLocalSongs, pendingCount } from "./local-enrichment";
import { findLyrics } from "./lyrics-server";
import { knownLocalIds, scanLocalSongs } from "./local-server";

const databasePath = () => process.env.SIDE_A_CATALOG_DB || join(process.cwd(), ".data", "catalog.sqlite3");
const ENRICHMENT_RETRY_DELAY_MS = 5 * 60_000;
let storePromise: Promise<CatalogStore> | undefined;
let refreshPromise: Promise<CatalogRefresh> | undefined;
let enrichmentRun: Promise<void> | undefined;
let enrichmentRetry: ReturnType<typeof setTimeout> | undefined;
let karaokeRun: Promise<void> | undefined;
let karaokeRetry: ReturnType<typeof setTimeout> | undefined;
const store = () => {
  if (!storePromise) {
    storePromise = openCatalogStore(databasePath()).catch(error => {
      storePromise = undefined;
      throw error;
    });
  }
  return storePromise;
};

export type CatalogRefresh = {
  songs: Song[];
  fetched: number;
  inserted: number;
  updated: number;
  /** Local songs still waiting for their catalog details. */
  pending: number;
  /** Online songs not yet checked for karaoke support. */
  karaokePending: number;
  error?: string;
};

const queryBatch = (config: ServerCatalogConfig, cursor: number) => {
  const all = [...new Set(effectiveCatalogQueries(config).map(query => query.trim()).filter(Boolean))];
  if (!all.length) return [];
  // A boot searches a rotating subset, so successive launches deliberately
  // discover different records instead of repeatedly asking for the same top hits.
  const count = Math.min(3, all.length);
  return Array.from({ length: count }, (_, index) => all[(cursor + index) % all.length]);
};

/**
 * Looks up covers, genres, artists and release dates for local songs in the
 * background. The library is usable immediately; details appear as they land.
 */
function startLocalEnrichment(repository: CatalogStore) {
  if (enrichmentRun) return;
  clearTimeout(enrichmentRetry);
  enrichmentRun = enrichLocalSongs(repository, createCatalogLookup(), {
    ids: knownLocalIds(),
    onError: error => console.error("Local song lookup paused", error),
  }).then(({ failed }) => {
    // A provider outage or rate limit: try again later without blocking anything.
    if (failed) {
      enrichmentRetry = setTimeout(() => startLocalEnrichment(repository), ENRICHMENT_RETRY_DELAY_MS);
      enrichmentRetry.unref?.();
    }
  }).catch(error => {
    console.error("Local song lookup failed", error);
  }).finally(() => { enrichmentRun = undefined; });
}

/** Works out in the background which online songs can be sung; the karaoke list fills in as it goes. */
function startKaraokeScan(repository: CatalogStore) {
  if (karaokeRun) return;
  clearTimeout(karaokeRetry);
  karaokeRun = scanKaraokeEligibility(repository, query => findLyrics(query), {
    onError: error => console.error("Karaoke eligibility check paused", error),
  }).then(({ failed }) => {
    if (failed) {
      karaokeRetry = setTimeout(() => startKaraokeScan(repository), ENRICHMENT_RETRY_DELAY_MS);
      karaokeRetry.unref?.();
    }
  }).catch(error => {
    console.error("Karaoke eligibility check failed", error);
  }).finally(() => { karaokeRun = undefined; });
}

/** Scans the configured folder, drops songs whose files are gone, and starts the lookup pass. */
async function syncLocalSongs(repository: CatalogStore) {
  try {
    const localSongs = await scanLocalSongs(process.env.SIDE_A_SONGS_DIRECTORY);
    if (localSongs.length) repository.upsertSongs(localSongs);
    // Only after a scan that succeeded: an unmounted drive must not wipe the library.
    repository.pruneLocalSongs(new Set(localSongs.map(song => song.id)));
    startLocalEnrichment(repository);
  } catch (error) {
    console.error("Failed to scan configured local song directory", error);
  }
}

const pending = (repository: CatalogStore) => pendingCount(repository, knownLocalIds());
const karaokePending = (repository: CatalogStore) => pendingKaraokeCount(repository);

export async function refreshPersistentCatalog(config: ServerCatalogConfig): Promise<CatalogRefresh> {
  if (refreshPromise) return refreshPromise;
  refreshPromise = (async () => {
    const repository = await store();
    const cursor = repository.getCursor();
    const queries = queryBatch(config, cursor);
    await syncLocalSongs(repository);
    try {
      const fetched = await fetchCatalogFromProviders({ ...config, queries, replaceSources: true });
      const changes = repository.upsertSongs(fetched);
      repository.setCursor(cursor + queries.length);
      await repository.save();
      startKaraokeScan(repository);
      return { songs: repository.listSongs(), fetched: fetched.length, ...changes, pending: pending(repository), karaokePending: karaokePending(repository) };
    } catch (error) {
      await repository.save();
      const songs = repository.listSongs();
      if (!songs.length) throw error;
      startKaraokeScan(repository);
      return {
        songs,
        fetched: 0,
        inserted: 0,
        updated: 0,
        pending: pending(repository),
        karaokePending: karaokePending(repository),
        error: error instanceof Error ? error.message : "Catalog refresh failed",
      };
    }
  })().finally(() => { refreshPromise = undefined; });
  return refreshPromise;
}

/** The saved library as it is now, without contacting any provider. */
export async function getPersistentLibrary(): Promise<{ songs: Song[]; pending: number; karaokePending: number }> {
  const repository = await store();
  startKaraokeScan(repository);
  return { songs: repository.listSongs(), pending: pending(repository), karaokePending: karaokePending(repository) };
}
