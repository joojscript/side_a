import { describe, expect, it } from "vitest";
import { assessCandidate, listVersions, parseSearchOutput, pickBest, rankCandidates, scoreCandidate, searchQuery, type VideoCandidate } from "./karaoke-search";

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

describe("re-arranged karaoke is not the original", () => {
	// Captured from `ytsearch10:Elvis Presley Can't Help Falling in Love karaoke`.
	const falling = { title: "Can't Help Falling in Love", artist: "Elvis Presley", duration: 180 };
	const rows: Array<[string, number, number, string, string]> = [
		["gd4mB-zUcO8", 214, 100476132, "Sing King", "Elvis Presley - Can't Help Falling In Love (Karaoke Version)"],
		["9rSgAeKmGRc", 181, 1485005, "RLucra Music", "Can't Help Falling In Love - (HD Karaoke) (Original Version!) Elvis Presley"],
		["PhsWc7F8VrA", 179, 242014, "VL", "Can't Help Falling In Love - Elvis Presley [KARAOKE with Backup Vocals in HQ]"],
		["Js6zYy77TnU", 188, 448454, "Zoom Karaoke Official", "Elvis Presley - Can't Help Falling In Love (Karaoke Version)"],
		["QYij7Pdg8XY", 198, 481815, "Sing2Piano | Piano Karaoke Instrumentals", "Elvis Presley - Can't Help Falling In Love (Karaoke Piano)"],
		["WiYcGbqwJSA", 178, 305811, "KaraFun Karaoke", "Can't Help Falling in Love - Elvis Presley (Blue Hawaii) | Karaoke Version | KaraFun"],
		["gmzJKb2rf4E", 196, 2490917, "KeysBeat Karaoke", "Elvis Presley - Can't Help Falling in Love (Karaoke Piano with Upright Bass)"],
		["etsTthXDLZI", 182, 1506537, "karaoke SESH", "Elvis Presley - Can't Help Falling In Love (Karaoke)"],
		["8W68XlK9Ac0", 294, 673509, "Kopa Kopi Karaoke", "CAN'T HELP FALLING IN LOVE \u2013 Elvis Presley | Smooth Jazz Karaoke \ud83c\udfb7\ud83d\udc9b"],
		["MqazV4hbu8E", 183, 76606568, "7clouds", "Elvis Presley - Can't Help Falling in Love (Lyrics)"],
	];
	const candidates = parseSearchOutput(rows.map(([id, duration, view_count, channel, title]) => JSON.stringify({ id, duration, view_count, channel, title })).join("\n"));
	const byId = (id: string) => candidates.find((candidate) => candidate.id === id)!;

	it("rules out piano, jazz and other re-arrangements, and says why", () => {
		expect(assessCandidate(byId("QYij7Pdg8XY"), falling, "karaoke")).toMatchObject({ confidence: 0, excluded: "piano" });
		expect(assessCandidate(byId("gmzJKb2rf4E"), falling, "karaoke")).toMatchObject({ confidence: 0, excluded: "piano" });
		expect(assessCandidate(byId("8W68XlK9Ac0"), falling, "karaoke")).toMatchObject({ confidence: 0, excluded: "genre" });
		expect(assessCandidate(byId("MqazV4hbu8E"), falling, "karaoke").relevant).toBe(false);
	});

	it("only ever picks a studio recreation of the original", () => {
		const ranked = rankCandidates(candidates, falling, "karaoke").map((entry) => entry.candidate.id);
		expect(ranked).not.toContain("QYij7Pdg8XY");
		expect(ranked).not.toContain("gmzJKb2rf4E");
		expect(ranked).not.toContain("8W68XlK9Ac0");
		expect(ranked.length).toBeGreaterThanOrEqual(5);
	});

	it("keeps the excluded versions in the list for a person to choose, after the believable ones", () => {
		const versions = listVersions(candidates, falling);
		const firstExcluded = versions.findIndex((version) => version.excluded);
		expect(firstExcluded).toBeGreaterThan(0);
		expect(versions.slice(0, firstExcluded).every((version) => !version.excluded && version.confidence >= 0.7)).toBe(true);
		expect(versions.slice(firstExcluded).map((version) => version.excluded)).toEqual(expect.arrayContaining(["piano", "genre"]));
		expect(versions.map((version) => version.candidate.id)).not.toContain("MqazV4hbu8E");
	});

	it("gives an equally convincing upload an order, favouring one that says it is the original", () => {
		const plain = { ...byId("etsTthXDLZI"), id: "plainplain1", channel: "Someone", duration: 181, views: undefined };
		const marked = { ...byId("etsTthXDLZI"), id: "markedmark1", channel: "Someone", duration: 181, views: undefined, title: "Elvis Presley - Can't Help Falling In Love (Karaoke) (Original Key)" };
		expect(rankCandidates([plain, marked], falling, "karaoke")[0].candidate.id).toBe("markedmark1");
	});

	it("excludes transposed backing tracks but not a song whose own title says so", () => {
		const transposed = { ...byId("etsTthXDLZI"), title: "Elvis Presley - Can't Help Falling In Love (Karaoke) Lower Key" };
		expect(assessCandidate(transposed, falling, "karaoke").excluded).toBe("key");
		expect(assessCandidate({ ...transposed, title: "Elvis Presley - Can't Help Falling In Love (Karaoke) -2 semitones" }, falling, "karaoke").excluded).toBe("key");
		const piano = { title: "Piano Man", artist: "Billy Joel", duration: 340 };
		expect(scoreCandidate({ ...byId("etsTthXDLZI"), title: "Billy Joel - Piano Man (Karaoke Version)", channel: "Sing King", duration: 340 }, piano, "karaoke")).toBeGreaterThanOrEqual(0.7);
	});
});
