import { describe, expect, it } from "vitest";
import { hasSyncedLines, lyricWindowsFromSynced } from "./karaoke";

const line = (time: number, text: string) => ({ time, text });

describe("lyricWindowsFromSynced", () => {
	it("runs each line until the next one starts", () => {
		expect(lyricWindowsFromSynced([line(10, "one"), line(14, "two"), line(19, "three")])).toEqual([
			{ start: 10, end: 14, text: "one" },
			{ start: 14, end: 19, text: "two" },
			{ start: 19, end: 24, text: "three" },
		]);
	});

	it("treats blank lines as breaks that end the previous line but are not scored", () => {
		expect(lyricWindowsFromSynced([line(5, "sung"), line(8, ""), line(40, "later")])).toEqual([
			{ start: 5, end: 8, text: "sung" },
			{ start: 40, end: 45, text: "later" },
		]);
	});

	it("caps long gaps and clips to the song duration", () => {
		expect(lyricWindowsFromSynced([line(0, "a"), line(60, "b")], 63)).toEqual([
			{ start: 0, end: 10, text: "a" },
			{ start: 60, end: 63, text: "b" },
		]);
	});
});

describe("hasSyncedLines", () => {
	it("needs a handful of timed, non-empty lines", () => {
		expect(hasSyncedLines(null)).toBe(false);
		expect(hasSyncedLines({ synced: [line(1, "a"), line(2, ""), line(3, "b")] })).toBe(false);
		expect(hasSyncedLines({ synced: [line(1, "a"), line(2, "b"), line(3, "c"), line(4, "d")] })).toBe(true);
	});
});
