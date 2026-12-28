import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createSeparator, demucsExecutable, findExecutable, type SeparatorDeps } from "./karaoke-separate";

const directories: string[] = [];
afterEach(async () => {
	await Promise.all(directories.splice(0).map(directory => rm(directory, { recursive: true, force: true })));
});
const folder = async () => {
	const directory = await mkdtemp(join(tmpdir(), "side-a-separate-"));
	directories.push(directory);
	return directory;
};

const song = { title: "Song", artist: "Artist", duration: 200 };

async function setup(overrides: Partial<SeparatorDeps> = {}) {
	const work = await folder();
	const output = await folder();
	const runs: Array<{ file: string; args: string[] }> = [];
	const separate = createSeparator({
		demucs: "/bin/demucs",
		tempRoot: work,
		originalAudio: async () => ({ path: "/cache/original.webm", duration: 201 }),
		run: async (file, args) => {
			runs.push({ file, args });
			// Demucs writes <out>/<model>/<track>/<stem>.wav
			const out = args[args.indexOf("-o") + 1];
			await mkdir(join(out, "htdemucs", "original"), { recursive: true });
			await writeFile(join(out, "htdemucs", "original", "no_vocals.wav"), "accompaniment");
			await writeFile(join(out, "htdemucs", "original", "vocals.wav"), "vocals");
		},
		...overrides,
	});
	return { separate, runs, output, work };
}

describe("createSeparator", () => {
	it("splits the original into two stems and keeps only the accompaniment", async () => {
		const { separate, runs, output } = await setup();
		const steps: string[] = [];
		const path = await separate(song, join(output, "key.instrumental"), step => steps.push(step));

		expect(path).toBe(join(output, "key.instrumental.wav"));
		expect(await readFile(path, "utf8")).toBe("accompaniment");
		expect(steps).toEqual(["original", "separating"]);
		expect(runs[0].file).toBe("/bin/demucs");
		expect(runs[0].args).toEqual(expect.arrayContaining(["--two-stems=vocals", "-n", "htdemucs", "/cache/original.webm"]));
	});

	it("passes the configured device to Demucs", async () => {
		const { separate, runs, output } = await setup({ device: "mps" });
		await separate(song, join(output, "key.instrumental"), () => {});
		expect(runs[0].args).toEqual(expect.arrayContaining(["-d", "mps"]));
	});

	it("refuses an original of a different length, since the lyrics would drift", async () => {
		const { separate, runs, output } = await setup({ originalAudio: async () => ({ path: "/cache/video.webm", duration: 245 }) });
		await expect(separate(song, join(output, "key.instrumental"), () => {})).rejects.toThrow(/lyric timings/);
		expect(runs).toEqual([]);
	});

	it("cleans up its working folder, even when Demucs fails", async () => {
		const { separate, output, work } = await setup({ run: async () => { throw new Error("out of memory"); } });
		await expect(separate(song, join(output, "key.instrumental"), () => {})).rejects.toThrow("out of memory");
		const { readdir } = await import("node:fs/promises");
		expect(await readdir(work)).toEqual([]);
	});

	it("fails clearly when Demucs leaves no accompaniment", async () => {
		const { separate, output } = await setup({ run: async () => {} });
		await expect(separate(song, join(output, "key.instrumental"), () => {})).rejects.toThrow(/no accompaniment/);
	});
});

describe("finding Demucs", () => {
	const present = (...paths: string[]) => (path: string) => paths.includes(path);

	it("finds an executable on the PATH", () => {
		expect(findExecutable("demucs", "/a:/b", present("/b/demucs"))).toBe("/b/demucs");
		expect(findExecutable("demucs", "/a:/b", present())).toBeUndefined();
	});

	it("is only available with both Demucs and ffmpeg", () => {
		const env = { PATH: "/bin" };
		expect(demucsExecutable(env, present("/bin/demucs", "/bin/ffmpeg"))).toBe("/bin/demucs");
		expect(demucsExecutable(env, present("/bin/demucs"))).toBeUndefined();
		expect(demucsExecutable(env, present("/bin/ffmpeg"))).toBeUndefined();
	});

	it("honours an explicit path to Demucs", () => {
		expect(demucsExecutable({ PATH: "/bin", SIDE_A_DEMUCS: "/opt/demucs" }, present("/bin/ffmpeg"))).toBe("/opt/demucs");
	});
});
