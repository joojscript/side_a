import { describe, expect, it } from "vitest";
import { parseSearchOutput, pickBest, scoreCandidate, searchQuery, type VideoCandidate } from "./karaoke-search";

const song = { title: "Don't Stop Believin'", artist: "Journey", duration: 251 };
const video = (title: string, overrides: Partial<VideoCandidate> = {}): VideoCandidate => ({
	id: "abcdefghijk", title, channel: "Some Channel", duration: 250, url: "https://www.youtube.com/watch?v=abcdefghijk", ...overrides,
});

describe("scoreCandidate", () => {
	it("accepts a karaoke upload with the right song, artist and length", () => {
		expect(scoreCandidate(video("Journey - Don't Stop Believin' (Karaoke Version)"), song, "karaoke")).toBeGreaterThanOrEqual(0.7);
	});

	it("trusts known karaoke channels even when the title omits the word", () => {
		const trusted = video("Journey - Don't Stop Believin'", { channel: "Sing King" });
		expect(scoreCandidate(trusted, song, "karaoke")).toBeGreaterThanOrEqual(0.9);
		expect(scoreCandidate(video("Journey - Don't Stop Believin'"), song, "karaoke")).toBe(0);
	});

	it("rejects other songs, covers, live takes and tutorials", () => {
		expect(scoreCandidate(video("Journey - Faithfully (Karaoke Version)"), song, "karaoke")).toBe(0);
		expect(scoreCandidate(video("Don't Stop Believin' karaoke cover by Anna"), song, "karaoke")).toBe(0);
		expect(scoreCandidate(video("Journey - Don't Stop Believin' (Live Karaoke)"), song, "karaoke")).toBe(0);
		expect(scoreCandidate(video("Don't Stop Believin' karaoke piano tutorial"), song, "karaoke")).toBe(0);
	});

	it("does not reject a word that is part of the song's own title", () => {
		const live = { title: "Live Forever", artist: "Oasis", duration: 276 };
		expect(scoreCandidate(video("Oasis - Live Forever (Karaoke Version)", { duration: 275 }), live, "karaoke")).toBeGreaterThanOrEqual(0.7);
	});

	it("rejects a video whose length is far from the song's", () => {
		expect(scoreCandidate(video("Journey - Don't Stop Believin' (Karaoke)", { duration: 600 }), song, "karaoke")).toBe(0);
		expect(scoreCandidate(video("Journey - Don't Stop Believin' (Karaoke)", { duration: 1 }), song, "karaoke")).toBe(0);
	});

	it("ignores a trailing feature or remaster note in the catalog title", () => {
		const featured = { title: "Moves Like Jagger (feat. Christina Aguilera)", artist: "Maroon 5", duration: 201 };
		expect(scoreCandidate(video("Maroon 5 - Moves Like Jagger (Karaoke Version)", { duration: 201 }), featured, "karaoke")).toBeGreaterThanOrEqual(0.7);
	});

	it("scores instrumentals separately from karaoke", () => {
		const instrumental = video("Journey - Don't Stop Believin' (Instrumental)");
		expect(scoreCandidate(instrumental, song, "instrumental")).toBeGreaterThanOrEqual(0.7);
		expect(scoreCandidate(instrumental, song, "karaoke")).toBe(0);
	});

	it("matches accented titles without accents", () => {
		const accented = { title: "Garota de Ipanema", artist: "Tom Jobim", duration: 300 };
		expect(scoreCandidate(video("Tom Jobim - Garota de Ipanema (Karaokê)", { duration: 300 }), accented, "karaoke")).toBeGreaterThanOrEqual(0.7);
		expect(scoreCandidate(video("Tom Jobím - Garôta de Ipanema karaoke", { duration: 300 }), accented, "karaoke")).toBeGreaterThanOrEqual(0.7);
	});

	it("tolerates a final word spelled with its dropped letters, but not a different short word", () => {
		expect(scoreCandidate(video("Journey - Don't Stop Believing [CC] [Karaoke Instrumental]"), song, "karaoke")).toBeGreaterThanOrEqual(0.7);
		const short = { title: "Love", artist: "Journey", duration: 250 };
		expect(scoreCandidate(video("Journey - Lovers (Karaoke Version)"), short, "karaoke")).toBe(0);
	});

	it("requires more than a title match when the song's length is unknown", () => {
		expect(scoreCandidate(video("Journey - Don't Stop Believin' (Karaoke)"), { ...song, duration: undefined }, "karaoke")).toBeLessThan(0.7);
	});
});

describe("pickBest", () => {
	it("returns the most confident believable candidate", () => {
		const best = pickBest([
			video("Journey - Don't Stop Believin' (Karaoke)", { id: "weakweakweak", channel: "Random" }),
			video("Journey - Don't Stop Believin' (Karaoke Version)", { id: "strongstrong", channel: "Karaoke Version" }),
		], song, "karaoke");
		expect(best?.candidate.id).toBe("strongstrong");
	});

	it("returns nothing when nothing clears the bar", () => {
		expect(pickBest([video("Journey - Don't Stop Believin' (Official Video)")], song, "karaoke")).toBeUndefined();
	});
});

describe("search helpers", () => {
	it("builds the search text", () => {
		expect(searchQuery(song, "karaoke")).toBe("Journey Don't Stop Believin' karaoke");
		expect(searchQuery(song, "instrumental")).toBe("Journey Don't Stop Believin' instrumental");
	});

	it("parses yt-dlp's flat search output and rebuilds URLs from ids", () => {
		const output = [
			JSON.stringify({ id: "abcdefghijk", title: "A", channel: "Chan", duration: 200, url: "javascript:alert(1)" }),
			"not json",
			JSON.stringify({ id: "bad id!", title: "B" }),
			JSON.stringify({ id: "lmnopqrstuv", title: "C", uploader: "Up" }),
		].join("\n");
		expect(parseSearchOutput(output)).toEqual([
			{ id: "abcdefghijk", title: "A", channel: "Chan", duration: 200, url: "https://www.youtube.com/watch?v=abcdefghijk" },
			{ id: "lmnopqrstuv", title: "C", channel: "Up", duration: undefined, url: "https://www.youtube.com/watch?v=lmnopqrstuv" },
		]);
	});
});

describe("a real search result page", () => {
	// Captured from `ytsearch8:Journey Don't Stop Believin' karaoke`.
	const rows: Array<[string, number, string, string]> = [
		["c8wn2fMYvns", 276, "Sing King", "Journey - Don't Stop Believin' (Karaoke Version)"],
		["u7nBhWkEIpM", 255, "karaoke SESH", "Journey - Don't Stop Believin' (Karaoke)"],
		["YRFNMAFL5j0", 258, "KaraFun Karaoke", "Don't Stop Believin' (Small Town Girl) - Journey | Karaoke Version | KaraFun"],
		["VcjzHMhBtf0", 252, "journey", "Journey - Don't Stop Believin' (Escape Tour 1981: Live In Houston)"],
	];
	const output = rows.map(([id, duration, channel, title]) => JSON.stringify({ id, duration, channel, title })).join("\n");

	it("never picks the band's live video and prefers a trusted karaoke channel", () => {
		const candidates = parseSearchOutput(output);
		expect(scoreCandidate(candidates[3], song, "karaoke")).toBe(0);
		expect(pickBest(candidates, song, "karaoke")?.candidate.channel).toMatch(/Sing King|KaraFun/);
		expect(candidates.slice(0, 3).every((candidate) => scoreCandidate(candidate, song, "karaoke") >= 0.7)).toBe(true);
	});
});
