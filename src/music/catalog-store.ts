import { existsSync } from "node:fs";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import initSqlJs, { type Database, type SqlJsStatic } from "sql.js";
import type { Song } from "./domain";

const schema = `
  CREATE TABLE IF NOT EXISTS songs (
    identity TEXT PRIMARY KEY,
    id TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL,
    artist TEXT NOT NULL,
    album TEXT,
    year INTEGER,
    genre TEXT,
    duration REAL NOT NULL DEFAULT 0,
    artwork_url TEXT,
    source TEXT NOT NULL DEFAULT 'remote',
    file_name TEXT,
    file_size INTEGER,
    mime_type TEXT,
    karaoke INTEGER NOT NULL DEFAULT 1,
    art INTEGER NOT NULL DEFAULT 0,
    first_seen_at INTEGER NOT NULL,
    last_seen_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS karaoke_status (
    song_id TEXT PRIMARY KEY,
    capable INTEGER NOT NULL,
    checked_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS state (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
`;

let sqlPromise: Promise<SqlJsStatic> | undefined;
const sqliteWasmPath = () => {
  if (process.env.SIDE_A_SQLITE_WASM) return process.env.SIDE_A_SQLITE_WASM;
  const candidates = [
    join(process.cwd(), "node_modules", "sql.js", "dist", "sql-wasm.wasm"),
    join(process.cwd(), "app", "server", "node_modules", "sql.js", "dist", "sql-wasm.wasm"),
    new URL("../../node_modules/sql.js/dist/sql-wasm.wasm", import.meta.url).pathname,
  ];
  return candidates.find(existsSync) ?? candidates[0];
};
const loadSql = () => {
  if (sqlPromise) return sqlPromise;
  const attempt = initSqlJs({ locateFile: sqliteWasmPath });
  sqlPromise = attempt;
  void attempt.catch(() => { if (sqlPromise === attempt) sqlPromise = undefined; });
  return attempt;
};

export const catalogIdentity = (title: string, artist: string) =>
  `${title.normalize("NFKC").trim().toLocaleLowerCase("en-US")}\u0000${artist.normalize("NFKC").trim().toLocaleLowerCase("en-US")}`;

const stableHash = (value: string) => {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index++) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
};

const durableId = (identity: string) => `remote:catalog:${stableHash(identity).toString(36)}`;

export type CatalogStore = {
  listSongs(): Song[];
  upsertSongs(songs: readonly Song[], fetchedAt?: number): { inserted: number; updated: number };
  getCursor(): number;
  setCursor(cursor: number): void;
  /** Local songs whose details were never looked up, or not found long enough ago to retry. */
  pendingLocal(retryBefore: number): PendingLocalSong[];
  /** Stores a catalog match for a local song, or records that none was found (`undefined`). */
  applyEnrichment(id: string, details: LocalEnrichment | undefined, at?: number): void;
  /** Removes local songs that are not in `keepIds` (their files are gone). Returns how many. */
  pruneLocalSongs(keepIds: ReadonlySet<string>): number;
  /** Online songs whose karaoke eligibility was never checked, or found lacking long enough ago to retry. */
  pendingKaraoke(retryBefore: number): PendingKaraokeSong[];
  /** Records whether a song can be sung (it has synced lyrics to build a karaoke track from). */
  setKaraokeCapable(id: string, capable: boolean, at?: number): void;
  save(): Promise<void>;
  close(): void;
};

export type PendingLocalSong = { id: string; title: string; artist: string };
export type PendingKaraokeSong = { id: string; title: string; artist: string; album?: string; duration: number };

/** Details a catalog match can add to a local song. Existing values are never replaced. */
export type LocalEnrichment = {
  artist?: string;
  album?: string;
  year?: number;
  genre?: string;
  duration?: number;
  artworkUrl?: string;
};

export async function openCatalogStore(path: string): Promise<CatalogStore> {
  const SQL = await loadSql();
  let data: Uint8Array | undefined;
  try { data = await readFile(path); } catch { /* The first run creates the database. */ }
  const database = data ? new SQL.Database(data) : new SQL.Database();
  database.run(schema);
  const columns = new Set((database.exec("PRAGMA table_info(songs)")[0]?.values ?? []).map(row => String(row[1])));
  for (const [name, definition] of [
    ["source", "TEXT NOT NULL DEFAULT 'remote'"],
    ["file_name", "TEXT"],
    ["file_size", "INTEGER"],
    ["mime_type", "TEXT"],
    ["metadata_status", "TEXT"],
    ["enriched_at", "INTEGER"],
  ] as const) {
    if (!columns.has(name)) database.run(`ALTER TABLE songs ADD COLUMN ${name} ${definition}`);
  }

  const listSongs = (): Song[] => {
    const statement = database.prepare(`
      SELECT songs.id AS id, title, artist, album, year, genre, duration, artwork_url, source, file_name, file_size, mime_type, metadata_status,
        CASE WHEN source = 'remote' THEN COALESCE(karaoke_status.capable, 0) ELSE karaoke END AS karaoke, art
      FROM songs LEFT JOIN karaoke_status ON karaoke_status.song_id = songs.id
      ORDER BY first_seen_at, songs.rowid
    `);
    const songs: Song[] = [];
    while (statement.step()) {
      const row = statement.getAsObject() as Record<string, string | number | null>;
      songs.push({
        id: String(row.id),
        title: String(row.title),
        artist: String(row.artist),
        album: row.album == null ? undefined : String(row.album),
        year: row.year == null ? undefined : Number(row.year),
        genre: row.genre == null ? undefined : String(row.genre),
        duration: Number(row.duration),
        artworkUrl: row.artwork_url == null ? undefined : String(row.artwork_url),
        audioUrl: row.source === "local" ? `/api/local-audio?id=${encodeURIComponent(String(row.id))}` : undefined,
        source: row.source === "local" ? "local" : "remote",
        fileName: row.file_name == null ? undefined : String(row.file_name),
        fileSize: row.file_size == null ? undefined : Number(row.file_size),
        mimeType: row.mime_type == null ? undefined : String(row.mime_type),
        karaoke: Boolean(row.karaoke),
        art: Number(row.art),
        metadataStatus: (row.metadata_status as Song["metadataStatus"] | null) ?? (row.source === "local" ? "local" : "enriched"),
      });
    }
    statement.free();
    return songs;
  };

  const upsertSongs = (songs: readonly Song[], fetchedAt = Date.now()) => {
    let inserted = 0;
    let updated = 0;
    database.run("BEGIN");
    try {
      const exists = database.prepare("SELECT 1 FROM songs WHERE identity = ?");
      const insert = database.prepare(`
        INSERT INTO songs (identity, id, title, artist, album, year, genre, duration, artwork_url, source, file_name, file_size, mime_type, metadata_status, karaoke, art, first_seen_at, last_seen_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      const update = database.prepare(`
        UPDATE songs SET title = ?, artist = CASE WHEN source = 'local' AND enriched_at IS NOT NULL THEN artist ELSE ? END, album = COALESCE(?, album), year = COALESCE(?, year),
          genre = COALESCE(?, genre), duration = CASE WHEN ? > 0 THEN ? ELSE duration END,
          artwork_url = COALESCE(?, artwork_url), source = ?, file_name = COALESCE(?, file_name),
          file_size = COALESCE(?, file_size), mime_type = COALESCE(?, mime_type),
          metadata_status = CASE WHEN source = 'local' AND enriched_at IS NOT NULL THEN metadata_status ELSE ? END,
          karaoke = ?, last_seen_at = ?
        WHERE identity = ?
      `);
      for (const song of songs) {
        const artist = song.artist.trim() || "Unknown artist";
        const identity = song.source === "local" ? song.id : catalogIdentity(song.title, artist);
        exists.bind([identity]);
        const found = exists.step();
        exists.reset();
        if (found) {
          update.run([song.title, artist, song.album ?? null, song.year ?? null, song.genre ?? null,
            song.duration, song.duration, song.artworkUrl ?? null, song.source, song.fileName ?? null,
            song.fileSize ?? null, song.mimeType ?? null, song.metadataStatus ?? null, song.karaoke ? 1 : 0, fetchedAt, identity]);
          updated++;
        } else {
          insert.run([identity, song.source === "local" ? song.id : durableId(identity), song.title, artist, song.album ?? null, song.year ?? null,
            song.genre ?? null, song.duration, song.artworkUrl ?? null, song.source, song.fileName ?? null,
            song.fileSize ?? null, song.mimeType ?? null, song.metadataStatus ?? null, song.karaoke ? 1 : 0,
            stableHash(identity) % 8, fetchedAt, fetchedAt]);
          inserted++;
        }
      }
      exists.free();
      insert.free();
      update.free();
      database.run("COMMIT");
    } catch (error) {
      database.run("ROLLBACK");
      throw error;
    }
    return { inserted, updated };
  };

  const pendingLocal = (retryBefore: number): PendingLocalSong[] => {
    const statement = database.prepare(`
      SELECT id, title, artist FROM songs
      WHERE source = 'local' AND (enriched_at IS NULL OR (metadata_status = 'unavailable' AND enriched_at < ?))
      ORDER BY first_seen_at, rowid
    `);
    statement.bind([retryBefore]);
    const rows: PendingLocalSong[] = [];
    while (statement.step()) {
      const row = statement.getAsObject() as Record<string, string>;
      rows.push({ id: String(row.id), title: String(row.title), artist: String(row.artist) });
    }
    statement.free();
    return rows;
  };

  const applyEnrichment = (id: string, details: LocalEnrichment | undefined, at = Date.now()) => {
    database.run(`
      UPDATE songs SET
        artist = CASE WHEN ? IS NOT NULL AND lower(artist) IN ('local file', 'unknown artist') THEN ? ELSE artist END,
        album = COALESCE(album, ?),
        year = COALESCE(year, ?),
        genre = COALESCE(genre, ?),
        duration = CASE WHEN duration > 0 THEN duration ELSE COALESCE(?, 0) END,
        artwork_url = COALESCE(artwork_url, ?),
        metadata_status = ?,
        enriched_at = ?
      WHERE id = ? AND source = 'local'
    `, [
      details?.artist ?? null, details?.artist ?? null, details?.album ?? null, details?.year ?? null,
      details?.genre ?? null, details?.duration ?? null, details?.artworkUrl ?? null,
      details ? "enriched" : "unavailable", at, id,
    ]);
  };

  const pruneLocalSongs = (keepIds: ReadonlySet<string>) => {
    const stale = listSongs().filter(song => song.source === "local" && !keepIds.has(song.id));
    if (!stale.length) return 0;
    database.run("BEGIN");
    try {
      for (const song of stale) database.run("DELETE FROM songs WHERE id = ? AND source = 'local'", [song.id]);
      database.run("COMMIT");
    } catch (error) {
      database.run("ROLLBACK");
      throw error;
    }
    return stale.length;
  };

  const pendingKaraoke = (retryBefore: number): PendingKaraokeSong[] => {
    const statement = database.prepare(`
      SELECT songs.id AS id, title, artist, album, duration FROM songs
      LEFT JOIN karaoke_status ON karaoke_status.song_id = songs.id
      WHERE source = 'remote' AND (karaoke_status.song_id IS NULL OR (karaoke_status.capable = 0 AND karaoke_status.checked_at < ?))
      ORDER BY first_seen_at, songs.rowid
    `);
    statement.bind([retryBefore]);
    const rows: PendingKaraokeSong[] = [];
    while (statement.step()) {
      const row = statement.getAsObject() as Record<string, string | number | null>;
      rows.push({ id: String(row.id), title: String(row.title), artist: String(row.artist), album: row.album == null ? undefined : String(row.album), duration: Number(row.duration) });
    }
    statement.free();
    return rows;
  };

  const setKaraokeCapable = (id: string, capable: boolean, at = Date.now()) => {
    database.run("INSERT OR REPLACE INTO karaoke_status (song_id, capable, checked_at) VALUES (?, ?, ?)", [id, capable ? 1 : 0, at]);
  };

  // The enrichment worker and a catalog refresh can both save; writing the same
  // temporary file concurrently would make one rename fail, so saves queue up.
  let saving: Promise<void> = Promise.resolve();
  const writeDatabase = async () => {
    await mkdir(dirname(path), { recursive: true });
    const temporary = `${path}.tmp`;
    await writeFile(temporary, database.export());
    await rename(temporary, path);
  };

  return {
    listSongs,
    upsertSongs,
    pendingLocal,
    applyEnrichment,
    pruneLocalSongs,
    pendingKaraoke,
    setKaraokeCapable,
    getCursor() {
      const result = database.exec("SELECT value FROM state WHERE key = 'discovery_cursor'");
      return Number(result[0]?.values[0]?.[0] ?? 0) || 0;
    },
    setCursor(cursor) {
      database.run("INSERT OR REPLACE INTO state (key, value) VALUES ('discovery_cursor', ?)", [String(cursor)]);
    },
    save() {
      const next = saving.then(writeDatabase);
      saving = next.catch(() => undefined);
      return next;
    },
    close() { database.close(); },
  };
}
