import { describe, expect, it } from "vitest";
import { artistsMatch, isUnknownArtist, normalizeForMatch, pickBestMatch, titlesMatch } from "./match";

describe("match normalization", () => {
	it("ignores case, accents, brackets, feature credits and version trailers", () => {
		expect(titlesMatch("Hey Jude", "Hey Jude (Remastered 2015)")).toBe(true);
		expect(titlesMatch("Hey Jude", "Hey Jude - Remastered 2015")).toBe(true);
		expect(titlesMatch("Canción", "cancion")).toBe(true);
		expect(titlesMatch("Song feat. Someone", "Song")).toBe(true);
		expect(normalizeForMatch("Rock & Roll")).toBe("rock and roll");
	});

	it("does not treat different titles as the same", () => {
		expect(titlesMatch("Yesterday", "Yesterday Once More")).toBe(false);
		expect(titlesMatch("", "")).toBe(false);
	});

	it("matches artists loosely but never on a single shared word", () => {
		expect(artistsMatch("Beatles", "The Beatles")).toBe(true);
		expect(artistsMatch("Miles Davis", "Miles Davis Quintet")).toBe(true);
		expect(artistsMatch("Prince", "Prince Royce")).toBe(false);
		expect(artistsMatch("Elvis Presley", "Wesley Willis")).toBe(false);
	});

	it("recognizes placeholder artists as unknown", () => {
		expect(isUnknownArtist("Local file")).toBe(true);
		expect(isUnknownArtist("unknown artist")).toBe(true);
		expect(isUnknownArtist(undefined)).toBe(true);
		expect(isUnknownArtist("Aretha Franklin")).toBe(false);
	});
});

describe("pickBestMatch", () => {
	const candidates = [
		{ title: "Respect", artist: "Otis Redding", album: "Otis Blue" },
		{ title: "Respect", artist: "Aretha Franklin", album: "I Never Loved a Man" },
		{ title: "Respect (Live)", artist: "Aretha Franklin" },
	];

	it("requires the artist when it is known", () => {
		expect(pickBestMatch({ title: "Respect", artist: "Aretha Franklin" }, candidates)?.album).toBe("I Never Loved a Man");
		expect(pickBestMatch({ title: "Respect", artist: "Someone Else" }, candidates)).toBeUndefined();
	});

	it("accepts an exact title alone when the artist is a placeholder", () => {
		expect(pickBestMatch({ title: "Respect", artist: "Local file" }, candidates)?.artist).toBe("Otis Redding");
	});

	it("rejects results whose title only partly overlaps", () => {
		expect(pickBestMatch({ title: "Resp" }, candidates)).toBeUndefined();
	});
});
