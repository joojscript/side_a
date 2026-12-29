import { describe, expect, it } from "vitest";
import { analyzeSinging, FRAME_SECONDS, groupScore, type LyricWindow, type PitchFrame } from "./scoring";

const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

/** One frame every 50 ms, sung at `midi(time)`; `null` is silence. */
function frames(from: number, to: number, midi: ((time: number) => number) | number | null, loudness = 0.1): PitchFrame[] {
	const out: PitchFrame[] = [];
	for (let time = from; time < to - 1e-9; time += FRAME_SECONDS) {
		const note = typeof midi === "function" ? midi(time) : midi;
		out.push(note === null
			? { time, frequency: null, confidence: 0, rms: 0.002 }
			: { time, frequency: hz(note), confidence: 0.95, rms: loudness });
	}
	return out;
}

// Eight lines of four seconds each, with a second of rest between them.
const windows: LyricWindow[] = Array.from({ length: 8 }, (_, line) => ({ start: 5 * line + 2, end: 5 * line + 6, text: `line ${line}` }));
const total = 42;
const scale = [60, 62, 64, 65, 67, 69, 71, 72];

/** A singer who holds scale notes through each line, starting `lateBy` seconds after the line begins. */
function sing(options: { lateBy?: number; skip?: (line: number) => boolean; detune?: (line: number) => number; wobble?: (time: number) => number; loudness?: number } = {}) {
	const { lateBy = 0, skip = () => false, detune = () => 0, wobble = () => 0, loudness = 0.1 } = options;
	const out = frames(0, total, null);
	windows.forEach((window, line) => {
		if (skip(line)) return;
		const note = scale[line] + detune(line);
		const sung = frames(window.start + lateBy, window.end, time => note + wobble(time), loudness);
		for (const frame of sung) out[Math.round(frame.time / FRAME_SECONDS)] = frame;
	});
	return out;
}

describe("analyzeSinging", () => {
	it("gives silence nothing", () => {
		const report = analyzeSinging(frames(0, total, null), windows);
		expect(report).toMatchObject({ score: 0, pitch: 0, lyrics: 0, timing: 0, voicedSeconds: 0, lines: { hit: 0, total: 8 } });
	});

	it("rewards a steady, in-tune singer who sings every line on time", () => {
		const report = analyzeSinging(sing(), windows);
		expect(report.score).toBeGreaterThanOrEqual(92);
		expect(report).toMatchObject({ timing: 100, lyrics: 100, lines: { hit: 8, total: 8 }, notes: 8 });
	});

	it("does not mark down a singer whose whole performance is a little sharp, only one who wanders", () => {
		const sharp = analyzeSinging(sing({ detune: () => 0.3 }), windows);
		expect(sharp.pitch).toBeGreaterThanOrEqual(95);

		const wandering = analyzeSinging(sing({ detune: line => [0, 0.5, 0.25, 0.75, 0.4, 0.9, 0.6, 0.15][line] }), windows);
		expect(wandering.pitch).toBeLessThan(sharp.pitch - 20);
	});

	it("accepts vibrato but not a siren slide", () => {
		const vibrato = analyzeSinging(sing({ wobble: time => 0.3 * Math.sin(2 * Math.PI * 5.5 * time) }), windows);
		expect(vibrato.pitch).toBeGreaterThanOrEqual(85);
		const siren = analyzeSinging(sing({ wobble: time => ((time * 1.3) % 4) }), windows);
		expect(siren.pitch).toBeLessThan(vibrato.pitch - 20);
	});

	it("counts the lines that were not sung", () => {
		const report = analyzeSinging(sing({ skip: line => line % 2 === 1 }), windows);
		expect(report.lines).toEqual({ hit: 4, total: 8 });
		expect(report.lyrics).toBe(50);
		expect(report.score).toBeLessThan(80);
	});

	it("marks down late entrances", () => {
		const onTime = analyzeSinging(sing(), windows);
		const late = analyzeSinging(sing({ lateBy: 1.8 }), windows);
		expect(late.timing).toBeLessThan(15);
		expect(late.score).toBeLessThan(onTime.score);
		expect(analyzeSinging(sing({ lateBy: 0.4 }), windows).timing).toBe(100);
	});

	it("ignores a quiet backing track leaking into the microphone", () => {
		const bleed = analyzeSinging(frames(0, total, 60, 0.012), windows);
		expect(bleed.score).toBe(0);
		expect(bleed.voicedSeconds).toBe(0);
	});

	it("still hears a quiet singer over a constant background", () => {
		const background = frames(0, total, null).map(frame => ({ ...frame, rms: 0.006 }));
		const quiet = sing({ loudness: 0.05 }).map((frame, index) => frame.frequency === null ? background[index] : frame);
		expect(analyzeSinging(quiet, windows).score).toBeGreaterThanOrEqual(85);
	});

	it("grades only what has been sung so far when given a time limit", () => {
		const live = analyzeSinging(sing({ skip: line => line >= 4 }), windows, { until: 22 });
		expect(live.lines).toEqual({ hit: 4, total: 4 });
		expect(live.score).toBeGreaterThanOrEqual(92);
		expect(analyzeSinging(sing({ skip: line => line >= 4 }), windows).lines).toEqual({ hit: 4, total: 8 });
	});

	it("falls back to participation when the song has no timed lyrics", () => {
		const report = analyzeSinging(sing(), []);
		expect(report.timing).toBeUndefined();
		expect(report.lines).toEqual({ hit: 0, total: 0 });
		expect(report.lyrics).toBeGreaterThan(60);
		expect(analyzeSinging(frames(0, total, null), []).score).toBe(0);
	});
});

describe("groupScore", () => {
	it("averages everyone's grade", () => {
		expect(groupScore([{ score: 90 }, { score: 70 }])).toBe(80);
		expect(groupScore([])).toBe(0);
	});
});
