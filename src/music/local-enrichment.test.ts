import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, describe, expect, it, vi } from "vitest";
import { openCatalogStore } from "./catalog-store";
import type { Song } from "./domain";
import { createCatalogLookup, enrichLocalSongs, pendingCount } from "./local-enrichment";

const directories: string[] = [];
afterEach(async () => Promise.all(directories.splice(0).map(path => rm(path, { recursive: true, force: true }))));

const openStore = async () => {
  const directory = await mkdtemp(join(tmpdir(), "side-a-enrich-"));
  directories.push(directory);
  const path = join(directory, "catalog.sqlite3");
  return { path, store: await openCatalogStore(path) };
};
const local = (id: string, title: string, artist = "Local file"): Song => ({
  id: `local:${id}`, title, artist, duration: 0, source: "local", karaoke: false, art: 0, metadataStatus: "local",
});
const noWait = { intervalMs: 0, sleep: async () => {} };

describe("enrichLocalSongs", () => {
  it("fills missing details without replacing what the file name already said", async () => {
    const { store } = await openStore();
    store.upsertSongs([local("a", "Respect", "Aretha Franklin"), local("b", "So What")]);
    const lookup = vi.fn(async ({ title }: { title: string }) => ({
      artist: title === "So What" ? "Miles Davis" : "Wrong Name", album: "Album", year: 1959, genre: "Jazz",
      duration: 545, artworkUrl: "https://img.example/cover.jpg",
    }));

    const result = await enrichLocalSongs(store, lookup, { ...noWait, ids: new Set(["local:a", "local:b"]) });
    const [respect, soWhat] = store.listSongs();

    expect(result).toEqual({ processed: 2, failed: false });
    expect(respect).toMatchObject({ artist: "Aretha Franklin", genre: "Jazz", year: 1959, artworkUrl: "https://img.example/cover.jpg", metadataStatus: "enriched" });
    expect(soWhat).toMatchObject({ artist: "Miles Davis", duration: 545, metadataStatus: "enriched" });
    expect(lookup).toHaveBeenCalledWith({ title: "So What", artist: "Local file" });
  });

  it("keeps enriched details when the folder is scanned again", async () => {
    const { store } = await openStore();
    store.upsertSongs([local("b", "So What")]);
    await enrichLocalSongs(store, async () => ({ artist: "Miles Davis", genre: "Jazz" }), { ...noWait, ids: new Set(["local:b"]) });

    store.upsertSongs([local("b", "So What")]); // the next boot's scan sees only the file name
    expect(store.listSongs()[0]).toMatchObject({ artist: "Miles Davis", genre: "Jazz", metadataStatus: "enriched" });
    expect(pendingCount(store, new Set(["local:b"]))).toBe(0);
  });

  it("records songs with no match and retries them only after the delay", async () => {
    const { store } = await openStore();
    store.upsertSongs([local("c", "Obscure Demo")]);
    const ids = new Set(["local:c"]);
    let clock = 1_000;
    const lookup = vi.fn(async () => undefined);

    await enrichLocalSongs(store, lookup, { ...noWait, ids, now: () => clock, retryAfterMs: 500 });
    expect(store.listSongs()[0].metadataStatus).toBe("unavailable");

    store.upsertSongs([local("c", "Obscure Demo")]); // a later folder scan must not forget the result
    expect(store.listSongs()[0].metadataStatus).toBe("unavailable");

    await enrichLocalSongs(store, lookup, { ...noWait, ids, now: () => clock, retryAfterMs: 500 });
    expect(lookup).toHaveBeenCalledTimes(1);

    clock += 1_000;
    await enrichLocalSongs(store, lookup, { ...noWait, ids, now: () => clock, retryAfterMs: 500 });
    expect(lookup).toHaveBeenCalledTimes(2);
  });

  it("stops on a provider failure and leaves the song pending instead of marking it unmatched", async () => {
    const { store } = await openStore();
    store.upsertSongs([local("d", "First"), local("e", "Second")]);
    const ids = new Set(["local:d", "local:e"]);
    const errors: unknown[] = [];
    const lookup = vi.fn(async () => { throw new Error("rate limited"); });

    const result = await enrichLocalSongs(store, lookup, { ...noWait, ids, onError: error => errors.push(error) });

    expect(result).toEqual({ processed: 0, failed: true });
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(errors).toHaveLength(1);
    expect(pendingCount(store, ids)).toBe(2);
    expect(store.listSongs().every(song => song.metadataStatus === "local")).toBe(true);
  });

  it("skips songs whose files are not present", async () => {
    const { store } = await openStore();
    store.upsertSongs([local("f", "Present"), local("g", "Missing")]);
    const lookup = vi.fn(async () => ({ genre: "Rock" }));
    await enrichLocalSongs(store, lookup, { ...noWait, ids: new Set(["local:f"]) });
    expect(lookup).toHaveBeenCalledTimes(1);
  });

  it("persists progress across a restart", async () => {
    const { path, store } = await openStore();
    store.upsertSongs([local("h", "Persisted")]);
    await enrichLocalSongs(store, async () => ({ genre: "Soul", artworkUrl: "https://img.example/p.jpg" }), { ...noWait, ids: new Set(["local:h"]) });
    store.close();

    const reopened = await openCatalogStore(path);
    expect(reopened.listSongs()[0]).toMatchObject({ genre: "Soul", artworkUrl: "https://img.example/p.jpg", metadataStatus: "enriched" });
    reopened.close();
  });
});

describe("pruneLocalSongs", () => {
  it("removes local songs whose files are gone and leaves online songs alone", async () => {
    const { store } = await openStore();
    const online: Song = { id: "remote:catalog:x", title: "Online", artist: "Someone", duration: 1, source: "remote", karaoke: true, art: 0 };
    store.upsertSongs([local("i", "Kept"), local("j", "Gone"), online]);

    expect(store.pruneLocalSongs(new Set(["local:i"]))).toBe(1);
    expect(store.listSongs().map(song => song.title).sort()).toEqual(["Kept", "Online"]);
  });
});

describe("createCatalogLookup", () => {
  const itunes = (results: unknown[]) => new Response(JSON.stringify({ results }), { status: 200 });
  const track = (trackName: string, artistName: string) => ({
    trackName, artistName, collectionName: "Album", primaryGenreName: "Rock", releaseDate: "1969-01-01T00:00:00Z",
    artworkUrl100: "https://img.example/100x100bb.jpg", previewUrl: "https://audio.example/preview.m4a", trackTimeMillis: 180000,
  });

  it("returns the verified match without the preview audio and searches by title alone for unknown artists", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(itunes([track("Other Song", "Nobody"), track("Come Together", "The Beatles")]));
    const { ItunesMetadataEnricher } = await import("./adapters");
    const result = await createCatalogLookup(new ItunesMetadataEnricher(fetcher))({ title: "Come Together", artist: "Local file" });

    expect(result).toMatchObject({ artist: "The Beatles", genre: "Rock", year: 1969, artworkUrl: "https://img.example/600x600bb.jpg", duration: 180 });
    expect(result).not.toHaveProperty("audioUrl");
    expect(new URL(String(fetcher.mock.calls[0][0])).searchParams.get("term")).toBe("Come Together");
  });

  it("does not accept a different song just because it was the top result", async () => {
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => itunes([track("Totally Different", "The Beatles")]));
    const { ItunesMetadataEnricher } = await import("./adapters");
    const { MusicBrainzEnricher } = await import("./remote");
    const lookup = createCatalogLookup(new ItunesMetadataEnricher(fetcher), new MusicBrainzEnricher(async () => new Response(JSON.stringify({ recordings: [] }))));
    expect(await lookup({ title: "Come Together", artist: "The Beatles" })).toBeUndefined();
  });

  it("falls back to MusicBrainz and adds a Cover Art Archive cover", async () => {
    const { ItunesMetadataEnricher } = await import("./adapters");
    const { MusicBrainzEnricher } = await import("./remote");
    const musicBrainz = new MusicBrainzEnricher(async () => new Response(JSON.stringify({ recordings: [{
      title: "Rare Song", length: 200000, "first-release-date": "1977-05-01",
      "artist-credit": [{ name: "Rare Band" }], releases: [{ id: "abc-123", title: "Rare Album" }],
    }] })));
    const lookup = createCatalogLookup(new ItunesMetadataEnricher(async () => itunes([])), musicBrainz);

    expect(await lookup({ title: "Rare Song", artist: "Rare Band" })).toMatchObject({
      album: "Rare Album", year: 1977, duration: 200, artworkUrl: "https://coverartarchive.org/release/abc-123/front-500",
    });
  });

  it("throws when iTunes refuses, so the outage is not recorded as 'no match'", async () => {
    const { ItunesMetadataEnricher } = await import("./adapters");
    const lookup = createCatalogLookup(new ItunesMetadataEnricher(async () => new Response("", { status: 403 })));
    await expect(lookup({ title: "Anything" })).rejects.toThrow(/403/);
  });
});
