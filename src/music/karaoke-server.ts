import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { promisify } from "node:util";
import { hasSyncedLines, type KaraokeQuery, type KaraokeState, type KaraokeStep, type KaraokeTrack, type KaraokeVersions } from "./karaoke";
import { listVersions, parseSearchOutput, rankCandidates, searchQuery, type SongInfo, type VideoCandidate } from "./karaoke-search";
import { createSeparator, demucsExecutable } from "./karaoke-separate";
import type { Lyrics } from "./lyrics";
import { findLyrics } from "./lyrics-server";
import { createLimiter, preloadSongAudio, resolveSongStream, ytDlpPath } from "./stream-server";

const execute = promisify(execFile);

/** Everything the resolver needs from the outside world, so it can be tested without YouTube. */
export type KaraokeDeps = {
	cacheDirectory: string;
	searchVideos(query: string): Promise<VideoCandidate[]>;
	/** Downloads the video (with its sound) to `<prefix>.<ext>` and resolves with the file path. */
	downloadVideo(candidate: VideoCandidate, prefix: string): Promise<string>;
	/** Downloads just the sound to `<prefix>.<ext>` and resolves with the file path. */
	downloadAudio(candidate: VideoCandidate, prefix: string): Promise<string>;
	/**
	 * Removes the vocals from the song's original recording, resolving with the
	 * accompaniment file. Absent when stem separation is not installed.
	 */
	separate?(song: SongInfo, prefix: string, report: (step: KaraokeStep) => void): Promise<string>;
	/** Timed lyrics for the song, which a built karaoke track is sung from. */
	findLyrics(song: SongInfo): Promise<Lyrics | null>;
	/** Which version of a song a person picked, remembered across restarts. Without it, choices last until restart. */
	choices?: ChoiceStore;
	now?: () => number;
};

export type ChoiceStore = {
	get(key: string): Promise<VideoCandidate | undefined>;
	set(key: string, candidate: VideoCandidate | undefined): Promise<void>;
};

const FAILED_RETRY_MS = 60_000;
const NO_SOURCE_RETRY_MS = 60 * 60_000;
const SEARCH_CACHE_MS = 10 * 60_000;

export const karaokeKey = (query: Pick<KaraokeQuery, "title" | "artist">) =>
	createHash("sha256").update(`${query.artist} ${query.title}`.normalize("NFKC").trim().toLocaleLowerCase("en-US")).digest("hex");

export const mediaUrlFor = (key: string, part: "video" | "instrumental") => `/api/karaoke-media?id=${key}&part=${part}`;

type Meta = { track: KaraokeTrack; file: string };

export function createKaraokeResolver(deps: KaraokeDeps) {
	const now = deps.now ?? Date.now;
	type Job = { state: KaraokeState; settledAt?: number; done: Promise<unknown> };
	const jobs = new Map<string, Job>();
	const searches = new Map<string, { at: number; found: Promise<VideoCandidate[]> }>();
	const remembered = new Map<string, VideoCandidate | undefined>();
	const metaPath = (key: string) => join(deps.cacheDirectory, `${key}.json`);

	async function readMeta(key: string): Promise<Meta | undefined> {
		try {
			const meta = JSON.parse(await readFile(metaPath(key), "utf8")) as Meta;
			// A cleaned-up cache directory must not leave a track pointing at nothing.
			if ((await stat(join(deps.cacheDirectory, meta.file))).size > 0) return meta;
		} catch { /* not cached */ }
		return undefined;
	}

	/** Search results are shared between preparing a track and listing its versions, for a few minutes. */
	function karaokeCandidates(song: SongInfo, key: string): Promise<VideoCandidate[]> {
		const cached = searches.get(key);
		if (cached && now() - cached.at < SEARCH_CACHE_MS) return cached.found;
		const found = deps.searchVideos(searchQuery(song, "karaoke"));
		searches.set(key, { at: now(), found });
		void found.catch(() => searches.delete(key));
		return found;
	}

	async function chosenFor(key: string): Promise<VideoCandidate | undefined> {
		if (remembered.has(key)) return remembered.get(key);
		const candidate = await deps.choices?.get(key).catch(() => undefined);
		remembered.set(key, candidate);
		return candidate;
	}

	async function build(song: SongInfo, key: string, report: (step: KaraokeStep) => void): Promise<KaraokeState> {
		await mkdir(deps.cacheDirectory, { recursive: true });
		const chosen = await chosenFor(key);
		const cached = await readMeta(key);
		// A track made before a different version was picked is not the one to play.
		if (cached && (!chosen || cached.track.sourceId === chosen.id)) return { status: "ready", track: cached.track };
		if (cached) await clearFiles(key);

		// A version a person picked goes first, then the automatic best matches.
		report("searching");
		const automatic = rankCandidates(await karaokeCandidates(song, key), song, "karaoke");
		const videos = [
			...(chosen ? [{ candidate: chosen, confidence: 1, chosen: true }] : []),
			...automatic.filter(entry => entry.candidate.id !== chosen?.id).map(entry => ({ ...entry, chosen: false })),
		];
		for (const found of videos.slice(0, chosen ? 3 : 2)) {
			try {
				report("downloading");
				const path = await deps.downloadVideo(found.candidate, join(deps.cacheDirectory, `${key}.video`));
				return await keep(key, path, {
					kind: "video",
					origin: "youtube-karaoke",
					mediaUrl: mediaUrlFor(key, "video"),
					sourceTitle: found.candidate.title,
					channel: found.candidate.channel,
					sourceId: found.candidate.id,
					duration: found.candidate.duration,
					confidence: found.confidence,
					...(found.chosen ? { chosen: true } : {}),
				});
			} catch (error) {
				// A removed or blocked video must not stop the next candidate, or the fallback below.
				console.error(`Karaoke video ${found.candidate.id} could not be downloaded`, error);
			}
		}

		// Otherwise build one: an instrumental to sing over, with lyrics timed to the original.
		report("lyrics");
		if (!hasSyncedLines(await deps.findLyrics(song))) return { status: "unavailable", reason: "no-source" };

		report("instrumental");
		// Lyric timings belong to the original recording, so the instrumental must be the same length.
		const instrumentals = rankCandidates(await deps.searchVideos(searchQuery(song, "instrumental")), song, "instrumental", { maxGap: 0.05, requireDuration: true });
		for (const found of instrumentals.slice(0, 2)) {
			try {
				report("downloading");
				const path = await deps.downloadAudio(found.candidate, join(deps.cacheDirectory, `${key}.instrumental`));
				return await keep(key, path, {
					kind: "built",
					origin: "youtube-instrumental",
					mediaUrl: mediaUrlFor(key, "instrumental"),
					sourceTitle: found.candidate.title,
					channel: found.candidate.channel,
					sourceId: found.candidate.id,
					confidence: found.confidence,
				});
			} catch (error) {
				console.error(`Instrumental ${found.candidate.id} could not be downloaded`, error);
			}
		}

		// Last resort: take the vocals out of the song itself.
		if (deps.separate) {
			try {
				const path = await deps.separate(song, join(deps.cacheDirectory, `${key}.instrumental`), report);
				return await keep(key, path, { kind: "built", origin: "separated", mediaUrl: mediaUrlFor(key, "instrumental") });
			} catch (error) {
				console.error("Vocal separation failed", error);
			}
		}
		return { status: "unavailable", reason: "no-source" };
	}

	/** Remembers a finished track on disk so a later session does not repeat the work. */
	async function keep(key: string, path: string, track: KaraokeTrack): Promise<KaraokeState> {
		await writeFile(metaPath(key), JSON.stringify({ track, file: path.slice(deps.cacheDirectory.length + 1) } satisfies Meta));
		return { status: "ready", track };
	}

	/**
	 * The current state of a song's karaoke track, starting its preparation on
	 * the first call. Poll it: preparing can take a while, and the same call
	 * keeps returning the same job until it settles.
	 */
	function stateFor(query: KaraokeQuery): KaraokeState {
		const key = karaokeKey(query);
		const existing = jobs.get(key);
		if (existing) {
			const retryAfter = existing.state.status === "unavailable" ? (existing.state.reason === "failed" ? FAILED_RETRY_MS : NO_SOURCE_RETRY_MS) : Infinity;
			if (existing.settledAt === undefined || now() - existing.settledAt < retryAfter) return existing.state;
		}
		return start(query, key, existing?.done).state;
	}

	function start(query: KaraokeQuery, key: string, after?: Promise<unknown>, clear = false): Job {
		const job: Job = { state: { status: "preparing", step: "searching" }, done: Promise.resolve() };
		jobs.set(key, job);
		const settle = (state: KaraokeState) => { job.state = state; job.settledAt = now(); };
		// A job replaced by a newer choice must finish first, or both would write the same files.
		job.done = (after ?? Promise.resolve()).catch(() => undefined)
			.then(() => clear ? clearFiles(key) : undefined)
			.then(() => build({ title: query.title, artist: query.artist, duration: query.duration }, key, step => { job.state = { status: "preparing", step }; }))
			.then(settle, error => {
				console.error("Failed to prepare karaoke track", error);
				settle({ status: "unavailable", reason: "failed" });
			});
		return job;
	}

	async function clearFiles(key: string) {
		for (const name of await readdir(deps.cacheDirectory).catch(() => [] as string[])) {
			if (name.startsWith(`${key}.`)) await rm(join(deps.cacheDirectory, name), { force: true });
		}
	}

	/** The karaoke versions found for a song, with the person's pick marked. */
	async function versions(query: KaraokeQuery): Promise<KaraokeVersions> {
		const key = karaokeKey(query);
		const song = { title: query.title, artist: query.artist, duration: query.duration };
		const [candidates, chosen] = await Promise.all([karaokeCandidates(song, key), chosenFor(key)]);
		const listed = listVersions(candidates, song);
		// A pick that no longer appears in the search is still shown, so it can be seen and undone.
		if (chosen && !listed.some(version => version.candidate.id === chosen.id)) listed.unshift({ candidate: chosen, confidence: 1 });
		return {
			chosen: chosen?.id,
			versions: listed.map(({ candidate, confidence, excluded }) => ({
				id: candidate.id, title: candidate.title, channel: candidate.channel, duration: candidate.duration, confidence, ...(excluded ? { excluded } : {}),
			})),
		};
	}

	/**
	 * Remembers which version to use (`undefined` returns to the automatic
	 * pick) and starts preparing it. Only versions seen in the song's search
	 * can be picked, so an id from a client is never fetched blindly.
	 */
	async function choose(query: KaraokeQuery, id: string | undefined): Promise<boolean> {
		const key = karaokeKey(query);
		let candidate: VideoCandidate | undefined;
		if (id !== undefined) {
			const found = await karaokeCandidates({ title: query.title, artist: query.artist, duration: query.duration }, key);
			candidate = found.find(entry => entry.id === id) ?? (await chosenFor(key).then(current => current?.id === id ? current : undefined));
			if (!candidate) return false;
		}
		remembered.set(key, candidate);
		await deps.choices?.set(key, candidate);
		const previous = jobs.get(key);
		// Starts straight away, queued behind any job still writing this song's files.
		if (previous || await readMeta(key)) start(query, key, previous?.done, true);
		return true;
	}

	/** The file behind a track's media URL, or undefined when it is not (or no longer) there. */
	async function mediaFile(key: string, part: string): Promise<string | undefined> {
		if (!/^[0-9a-f]{64}$/.test(key) || !/^(video|instrumental)$/.test(part)) return undefined;
		const name = (await readdir(deps.cacheDirectory).catch(() => [])).find(file => file.startsWith(`${key}.${part}.`) && !/\.(part|ytdl|json)$/.test(file));
		return name ? join(deps.cacheDirectory, name) : undefined;
	}

	return { stateFor, mediaFile, versions, choose };
}

const positive = (value: string | undefined, fallback: number) => Math.max(1, Math.floor(Number(value)) || fallback);
const lookups = createLimiter(positive(process.env.SIDE_A_MAX_LOOKUPS, 3));
const transfers = createLimiter(positive(process.env.SIDE_A_MAX_KARAOKE_DOWNLOADS, 2));

/** Picks are kept in one small file next to the catalog database, so they survive a cleaned cache. */
export function fileChoiceStore(path: string): ChoiceStore {
	let loaded: Promise<Record<string, VideoCandidate>> | undefined;
	const read = () => loaded ??= readFile(path, "utf8").then(text => JSON.parse(text) as Record<string, VideoCandidate>).catch((): Record<string, VideoCandidate> => ({}));
	return {
		async get(key) { return (await read())[key]; },
		async set(key, candidate) {
			const all = await read();
			if (candidate) all[key] = candidate;
			else delete all[key];
			await mkdir(dirname(path), { recursive: true });
			await writeFile(path, JSON.stringify(all));
		},
	};
}

export const karaokeCacheDirectory = () => process.env.SIDE_A_KARAOKE_CACHE ?? join(tmpdir(), "side-a-karaoke-cache");

const separations = createLimiter(1);

/** Stem separation, when Demucs and ffmpeg are installed; one song at a time since it saturates the CPU. */
const liveSeparator = (): KaraokeDeps["separate"] => {
	const demucs = demucsExecutable();
	if (!demucs) return undefined;
	const separate = createSeparator({
		demucs,
		device: process.env.SIDE_A_DEMUCS_DEVICE || undefined,
		originalAudio: async song => {
			const [path, stream] = await Promise.all([preloadSongAudio(song.title, song.artist), resolveSongStream(song.title, song.artist).catch(() => undefined)]);
			return { path, duration: stream?.duration };
		},
		run: (file, args, options) => execute(file, args, { maxBuffer: 10 * 1024 * 1024, ...options }),
	});
	return (song, prefix, report) => separations.run(prefix, () => separate(song, prefix, report));
};

const liveDeps = (): KaraokeDeps => ({
	separate: liveSeparator(),
	cacheDirectory: karaokeCacheDirectory(),
	searchVideos: query => lookups.run(`search:${query}`, () => execute(
		ytDlpPath,
		["--flat-playlist", "--dump-json", "--no-warnings", "--", `ytsearch8:${query}`],
		{ maxBuffer: 10 * 1024 * 1024, timeout: 30_000 },
	)).then(({ stdout }) => parseSearchOutput(stdout)),
	downloadVideo: (candidate, prefix) => download(candidate, prefix, [
		// One file with picture and sound together: no ffmpeg needed to merge streams.
		"--format", "b[ext=mp4][height<=720]/b[height<=720]/b",
	]),
	downloadAudio: (candidate, prefix) => download(candidate, prefix, ["--format", "bestaudio/best"]),
	findLyrics: song => findLyrics(song),
	choices: fileChoiceStore(process.env.SIDE_A_KARAOKE_CHOICES ?? join(process.cwd(), ".data", "karaoke-choices.json")),
});

const download = (candidate: VideoCandidate, prefix: string, format: string[]) => transfers.run(`${prefix}:${candidate.id}`, async () => {
	await execute(ytDlpPath, [
		"--no-playlist", "--no-warnings",
		...format,
		"--output", `${prefix}.%(ext)s`,
		"--", candidate.url,
	], { maxBuffer: 10 * 1024 * 1024, timeout: 300_000 });
	const directory = dirname(prefix);
	const base = basename(prefix);
	const file = (await readdir(directory)).find(name => name.startsWith(`${base}.`) && !/\.(part|ytdl)$/.test(name));
	if (!file || !(await stat(join(directory, file))).size) throw new Error("yt-dlp produced no media file");
	return join(directory, file);
});

let resolver: ReturnType<typeof createKaraokeResolver> | undefined;
/** The shared resolver, created on first use so configuration is read at run time. */
export const karaoke = () => resolver ??= createKaraokeResolver(liveDeps());
