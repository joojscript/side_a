import { describe, expect, it } from "vitest";
import { activeLyricIndex, lyricsFromRecord, parseSyncedLyrics, plainLyricsText } from "./lyrics";
import { findLyrics } from "./lyrics-server";

describe("parseSyncedLyrics", () => {
	it("reads timestamps, ignores metadata and orders lines", () => {
		const lines = parseSyncedLyrics("[ar:Someone]\n[00:12.50] Second\n[00:01.5]First\n[00:30][01:00.05] Chorus");
		expect(lines).toEqual([
			{ time: 1.5, text: "First" },
			{ time: 12.5, text: "Second" },
			{ time: 30, text: "Chorus" },
			{ time: 60.05, text: "Chorus" },
		]);
	});
});

describe("activeLyricIndex", () => {
	const lines = [{ time: 5, text: "a" }, { time: 10, text: "b" }, { time: 20, text: "c" }];
	it("finds the line being sung", () => {
		expect(activeLyricIndex(lines, 0)).toBe(-1);
		expect(activeLyricIndex(lines, 5)).toBe(0);
		expect(activeLyricIndex(lines, 19.9)).toBe(1);
		expect(activeLyricIndex(lines, 99)).toBe(2);
	});
});

describe("lyricsFromRecord", () => {
	it("prefers synced lyrics and falls back to plain text", () => {
		expect(lyricsFromRecord({ syncedLyrics: "[00:01.00] Hi", plainLyrics: "Hi" })?.synced).toHaveLength(1);
		expect(lyricsFromRecord({ syncedLyrics: "", plainLyrics: "Hi" })).toEqual({ plain: "Hi" });
		expect(lyricsFromRecord({ instrumental: true })).toEqual({ instrumental: true });
		expect(lyricsFromRecord({ plainLyrics: null })).toBeUndefined();
	});
});

describe("findLyrics", () => {
	it("falls back to a search when the exact lookup misses and skips other recordings", async () => {
		const calls: string[] = [];
		const fetcher = (async (input: string) => {
			calls.push(input);
			if (input.includes("/get?")) return new Response("{}", { status: 404 });
			return Response.json([
				{ plainLyrics: "wrong take", duration: 400 },
				{ plainLyrics: "right take", duration: 181 },
			]);
		}) as unknown as typeof fetch;
		const lyrics = await findLyrics({ title: "Fallback Song", artist: "Tester", duration: 180 }, fetcher);
		expect(lyrics).toEqual({ plain: "right take" });
		expect(calls).toHaveLength(2);
	});
});

describe("plainLyricsText", () => {
	it("prefers the provider's plain text", () => {
		expect(plainLyricsText({ plain: "One\nTwo", synced: [{ time: 1, text: "Other" }] })).toBe("One\nTwo");
	});

	it("falls back to the timed lines without their times, keeping stanza breaks", () => {
		const synced = [{ time: 1, text: "One" }, { time: 2, text: "Two" }, { time: 3, text: "" }, { time: 4, text: "" }, { time: 5, text: "Three" }];
		expect(plainLyricsText({ synced })).toBe("One\nTwo\n\nThree");
	});

	it("is empty for an instrumental", () => {
		expect(plainLyricsText({ instrumental: true })).toBe("");
	});
});
