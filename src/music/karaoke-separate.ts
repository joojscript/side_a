import { existsSync } from "node:fs";
import { copyFile, mkdtemp, readdir, rename, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import type { KaraokeStep } from "./karaoke";
import type { SongInfo } from "./karaoke-search";

/** The song as it was released, with vocals: the material an instrumental is separated from. */
export type OriginalAudio = { path: string; duration?: number };

export type SeparatorDeps = {
	demucs: string;
	/** `cpu`, `mps` or `cuda`; Demucs picks one itself when unset. */
	device?: string;
	originalAudio(song: SongInfo): Promise<OriginalAudio>;
	run(file: string, args: string[], options: { timeout: number }): Promise<unknown>;
	tempRoot?: string;
};

/**
 * Lyric timings belong to the original recording. Audio found for the song
 * that is a different length is a different edit, so separating it would give
 * an instrumental the lyrics drift against.
 */
const MAX_LENGTH_GAP = 0.05;
const SEPARATION_TIMEOUT_MS = 20 * 60_000;

/** The first executable called `name` on the PATH, if any. */
export function findExecutable(name: string, searchPath = process.env.PATH ?? "", exists: (path: string) => boolean = existsSync): string | undefined {
	const names = process.platform === "win32" ? [`${name}.exe`, `${name}.cmd`, name] : [name];
	for (const directory of searchPath.split(delimiter).filter(Boolean)) {
		for (const candidate of names) {
			const path = join(directory, candidate);
			if (exists(path)) return path;
		}
	}
	return undefined;
}

/**
 * Where Demucs is, or undefined when stem separation is not set up. Demucs
 * also needs ffmpeg to read anything but WAV, so both must be present.
 */
export function demucsExecutable(env: NodeJS.ProcessEnv = process.env, exists: (path: string) => boolean = existsSync): string | undefined {
	const demucs = env.SIDE_A_DEMUCS || findExecutable("demucs", env.PATH, exists);
	const ffmpeg = findExecutable("ffmpeg", env.PATH, exists);
	return demucs && ffmpeg ? demucs : undefined;
}

async function findFile(directory: string, name: string): Promise<string | undefined> {
	for (const entry of await readdir(directory, { withFileTypes: true })) {
		const path = join(directory, entry.name);
		if (entry.isDirectory()) {
			const found = await findFile(path, name);
			if (found) return found;
		} else if (entry.name === name) return path;
	}
	return undefined;
}

/**
 * Builds the function that removes a song's vocals: it takes the original
 * recording, runs Demucs' two-stem split, and keeps the accompaniment as
 * `<prefix>.wav`. It takes minutes, so callers run it in the background.
 */
export function createSeparator(deps: SeparatorDeps) {
	return async function separate(song: SongInfo, prefix: string, report: (step: KaraokeStep) => void): Promise<string> {
		report("original");
		const original = await deps.originalAudio(song);
		if (song.duration && original.duration && Math.abs(original.duration - song.duration) / song.duration > MAX_LENGTH_GAP) {
			throw new Error(`The original recording is ${Math.round(original.duration)}s but the song is ${Math.round(song.duration)}s, so lyric timings would not line up`);
		}

		report("separating");
		const work = await mkdtemp(join(deps.tempRoot ?? tmpdir(), "side-a-demucs-"));
		try {
			await deps.run(deps.demucs, [
				"--two-stems=vocals",
				"-n", "htdemucs",
				...(deps.device ? ["-d", deps.device] : []),
				"-o", work,
				original.path,
			], { timeout: SEPARATION_TIMEOUT_MS });
			const accompaniment = await findFile(work, "no_vocals.wav");
			if (!accompaniment || !(await stat(accompaniment)).size) throw new Error("Demucs produced no accompaniment");
			const target = `${prefix}.wav`;
			// The temporary folder may be on another volume; copying is the fallback.
			await rename(accompaniment, target).catch(() => copyFile(accompaniment, target));
			return target;
		} finally {
			await rm(work, { recursive: true, force: true });
		}
	};
}
