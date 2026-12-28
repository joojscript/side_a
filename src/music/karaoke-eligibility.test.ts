import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { openCatalogStore } from "./catalog-store";
import type { Song } from "./domain";
import { pendingKaraokeCount, scanKaraokeEligibility } from "./karaoke-eligibility";

const directories: string[] = [];
afterEach(async () => {
	await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

const store = async () => {
	const directory = await mkdtemp(join(tmpdir(), "side-a-karaoke-"));
	directories.push(directory);
	return openCatalogStore(join(directory, "catalog.sqlite3"));
};
const song = (title: string, overrides: Partial<Song> = {}): Song => ({
	id: `x:${title}`, title, artist: "Artist", duration: 200, source: "remote", karaoke: true, art: 0, ...overrides,
});
const synced = { synced: [1, 2, 3, 4].map((time) => ({ time, text: `line ${time}` })) };
const sleep = async () => {};

describe("karaoke eligibility", () => {
	it("keeps online songs out of the karaoke list until they are checked, then lists only singable ones", async () => {
		const catalog = await store();
		catalog.upsertSongs([song("Singable"), song("Plain only"), song("Not found")]);
		expect(catalog.listSongs().filter((item) => item.karaoke)).toEqual([]);
		expect(pendingKaraokeCount(catalog)).toBe(3);

		const answers: Record<string, unknown> = { Singable: synced, "Plain only": { plain: "words" }, "Not found": null };
		const result = await scanKaraokeEligibility(catalog, async ({ title }) => answers[title] as never, { sleep });

		expect(result).toEqual({ processed: 3, failed: false });
		expect(catalog.listSongs().filter((item) => item.karaoke).map((item) => item.title)).toEqual(["Singable"]);
		expect(pendingKaraokeCount(catalog)).toBe(0);
		catalog.close();
	});

	it("retries songs that lacked timed lyrics only after the retry window", async () => {
		const catalog = await store();
		catalog.upsertSongs([song("Later")]);
		await scanKaraokeEligibility(catalog, async () => null, { sleep, now: () => 1_000 });
		expect(pendingKaraokeCount(catalog, 5_000, 2_000)).toBe(0);
		expect(pendingKaraokeCount(catalog, 5_000, 10_000)).toBe(1);
		catalog.close();
	});

	it("stops at a provider failure and leaves the remaining songs pending", async () => {
		const catalog = await store();
		catalog.upsertSongs([song("First"), song("Second")]);
		let calls = 0;
		const result = await scanKaraokeEligibility(catalog, async () => {
			calls += 1;
			if (calls === 2) throw new Error("LRCLIB down");
			return synced;
		}, { sleep });
		expect(result).toEqual({ processed: 1, failed: true });
		expect(pendingKaraokeCount(catalog)).toBe(1);
		catalog.close();
	});

	it("does not touch local songs, which keep their own flag", async () => {
		const catalog = await store();
		catalog.upsertSongs([song("My file", { id: "local:a", source: "local", karaoke: false })]);
		expect(pendingKaraokeCount(catalog)).toBe(0);
		catalog.close();
	});
});
