import { join } from "node:path";
import { fetchCatalogFromProviders, effectiveCatalogQueries, type ServerCatalogConfig } from "./catalog-server";
import { openCatalogStore, type CatalogStore } from "./catalog-store";
import type { Song } from "./domain";
import { scanLocalSongs } from "./local-server";

const databasePath = () => process.env.SIDE_A_CATALOG_DB || join(process.cwd(), ".data", "catalog.sqlite3");
let storePromise: Promise<CatalogStore> | undefined;
let refreshPromise: Promise<CatalogRefresh> | undefined;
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

export async function refreshPersistentCatalog(config: ServerCatalogConfig): Promise<CatalogRefresh> {
  if (refreshPromise) return refreshPromise;
  refreshPromise = (async () => {
    const repository = await store();
    const cursor = repository.getCursor();
    const queries = queryBatch(config, cursor);
    try {
      let localSongs: Song[] = [];
      try {
        localSongs = await scanLocalSongs(process.env.SIDE_A_SONGS_DIRECTORY);
        if (localSongs.length) repository.upsertSongs(localSongs);
      } catch (error) {
        console.error("Failed to scan configured local song directory", error);
      }
      const fetched = await fetchCatalogFromProviders({ ...config, queries, replaceSources: true });
      const changes = repository.upsertSongs(fetched);
      repository.setCursor(cursor + queries.length);
      await repository.save();
      return { songs: repository.listSongs(), fetched: fetched.length, ...changes };
    } catch (error) {
      await repository.save();
      const songs = repository.listSongs();
      if (!songs.length) throw error;
      return {
        songs,
        fetched: 0,
        inserted: 0,
        updated: 0,
        error: error instanceof Error ? error.message : "Catalog refresh failed",
      };
    }
  })().finally(() => { refreshPromise = undefined; });
  return refreshPromise;
}
