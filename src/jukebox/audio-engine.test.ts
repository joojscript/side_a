import { describe, expect, it } from "vitest";
import { detectPitch } from "./audio-engine";

const RATE = 44100;
const tone = (frequency: number, harmonics = [1], amplitude = 0.3) => {
	const buffer = new Float32Array(2048);
	for (let i = 0; i < buffer.length; i += 1) {
		buffer[i] = harmonics.reduce((sum, weight, index) => sum + weight * Math.sin(2 * Math.PI * frequency * (index + 1) * i / RATE), 0) * amplitude / harmonics.length;
	}
	return buffer;
};
const cents = (actual: number, expected: number) => 1200 * Math.log2(actual / expected);

describe("detectPitch", () => {
	it.each([110, 196, 261.63, 440, 659.25, 880])("finds %f Hz to within a few cents", frequency => {
		const { frequency: found } = detectPitch(tone(frequency), RATE);
		expect(found).not.toBeNull();
		expect(Math.abs(cents(found!, frequency))).toBeLessThan(8);
	});

	it("does not drop an octave when the harmonics are strong, as a voice's are", () => {
		const { frequency } = detectPitch(tone(220, [0.6, 1, 0.9, 0.5]), RATE);
		expect(Math.abs(cents(frequency!, 220))).toBeLessThan(10);
	});

	it("treats noise and near-silence as unvoiced", () => {
		const noise = new Float32Array(2048).map(() => (Math.random() - 0.5) * 0.4);
		expect(detectPitch(noise, RATE).frequency).toBeNull();
		expect(detectPitch(tone(220, [1], 0.004), RATE).frequency).toBeNull();
	});

	it("works at other sample rates", () => {
		const buffer = new Float32Array(2048).map((_, i) => 0.3 * Math.sin(2 * Math.PI * 330 * i / 48000));
		expect(Math.abs(cents(detectPitch(buffer, 48000).frequency!, 330))).toBeLessThan(8);
	});
});
