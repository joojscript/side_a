import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, describe, expect, it } from "vitest";
import type { Song } from "./domain";
import { catalogIdentity, openCatalogStore } from "./catalog-store";

const directories: string[] = [];
const song = (overrides: Partial<Song> = {}): Song => ({
  id: "provider:anything",
  title: "Kind of Blue",
  artist: "Miles Davis",
  album: "Kind of Blue",
  duration: 270,
  source: "remote",
  karaoke: true,
  art: 0,
  metadataStatus: "enriched",
  ...overrides,
});

async function pathForTest() {
  const directory = await mkdtemp(join(tmpdir(), "side-a-catalog-"));
  directories.push(directory);
  return join(directory, "catalog.sqlite3");
}

afterEach(async () => {
  await Promise.all(directories.splice(0).map(directory => rm(directory, { recursive: true, force: true })));
});

describe("catalog store", () => {
  it("normalizes title and artist identities", () => {
    expect(catalogIdentity("  CAFÉ  ", "Miles DAVIS")).toBe(catalogIdentity("café", "miles davis"));
  });

  it("deduplicates provider results and preserves the durable id", async () => {
    const store = await openCatalogStore(await pathForTest());
    const first = store.upsertSongs([song()]);
    const id = store.listSongs()[0].id;
    const second = store.upsertSongs([song({ id: "another-provider", title: " KIND OF BLUE ", artworkUrl: "https://example.test/art.jpg" })]);

    expect(first).toEqual({ inserted: 1, updated: 0 });
    expect(second).toEqual({ inserted: 0, updated: 1 });
    expect(store.listSongs()).toHaveLength(1);
    expect(store.listSongs()[0]).toMatchObject({ id, artworkUrl: "https://example.test/art.jpg" });
    store.close();
  });

  it("persists songs and the discovery cursor across reopen", async () => {
    const path = await pathForTest();
    const first = await openCatalogStore(path);
    first.upsertSongs([song(), song({ title: "So What" })]);
    first.setCursor(7);
    await first.save();
    first.close();

    const reopened = await openCatalogStore(path);
    expect(reopened.listSongs().map(item => item.title)).toEqual(["Kind of Blue", "So What"]);
    expect(reopened.getCursor()).toBe(7);
    reopened.close();
  });
});
