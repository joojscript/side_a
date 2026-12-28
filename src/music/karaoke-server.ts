import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import type { KaraokeQuery, KaraokeState, KaraokeStep, KaraokeTrack } from "./karaoke";
import { parseSearchOutput, pickBest, searchQuery, type SongInfo, type VideoCandidate } from "./karaoke-search";
import { createLimiter, ytDlpPath } from "./stream-server";

const execute = promisify(execFile);

/** Everything the resolver needs from the outside world, so it can be tested without YouTube. */
export type KaraokeDeps = {
	cacheDirectory: string;
	searchVideos(query: string): Promise<VideoCandidate[]>;
	/** Downloads the video (with its sound) to `<prefix>.<ext>` and resolves with the file path. */
	downloadVideo(candidate: VideoCandidate, prefix: string): Promise<string>;
	now?: () => number;
};

const FAILED_RETRY_MS = 60_000;
const NO_SOURCE_RETRY_MS = 60 * 60_000;

export const karaokeKey = (query: Pick<KaraokeQuery, "title" | "artist">) =>
	createHash("sha256").update(`${query.artist} ${query.title}`.normalize("NFKC").trim().toLocaleLowerCase("en-US")).digest("hex");

export const mediaUrlFor = (key: string, part: "video" | "instrumental") => `/api/karaoke-media?id=${key}&part=${part}`;

type Meta = { track: KaraokeTrack; file: string };

export function createKaraokeResolver(deps: KaraokeDeps) {
	const now = deps.now ?? Date.now;
	const jobs = new Map<string, { state: KaraokeState; settledAt?: number }>();
	const metaPath = (key: string) => join(deps.cacheDirectory, `${key}.json`);

	async function readMeta(key: string): Promise<Meta | undefined> {
		try {
			const meta = JSON.parse(await readFile(metaPath(key), "utf8")) as Meta;
			// A cleaned-up cache directory must not leave a track pointing at nothing.
			if ((await stat(join(deps.cacheDirectory, meta.file))).size > 0) return meta;
		} catch { /* not cached */ }
		return undefined;
	}

	async function build(song: SongInfo, key: string, report: (step: KaraokeStep) => void): Promise<KaraokeState> {
		await mkdir(deps.cacheDirectory, { recursive: true });
		const cached = await readMeta(key);
		if (cached) return { status: "ready", track: cached.track };

		report("searching");
		const found = pickBest(await deps.searchVideos(searchQuery(song, "karaoke")), song, "karaoke");
		if (!found) return { status: "unavailable", reason: "no-source" };

		report("downloading");
		const path = await deps.downloadVideo(found.candidate, join(deps.cacheDirectory, `${key}.video`));
		const file = path.slice(deps.cacheDirectory.length + 1);
		const track: KaraokeTrack = {
			kind: "video",
			origin: "youtube-karaoke",
			mediaUrl: mediaUrlFor(key, "video"),
			sourceTitle: found.candidate.title,
			channel: found.candidate.channel,
			confidence: found.confidence,
		};
		await writeFile(metaPath(key), JSON.stringify({ track, file } satisfies Meta));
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
		const job: { state: KaraokeState; settledAt?: number } = { state: { status: "preparing", step: "searching" } };
		jobs.set(key, job);
		const settle = (state: KaraokeState) => { job.state = state; job.settledAt = now(); };
		void build({ title: query.title, artist: query.artist, duration: query.duration }, key, step => { job.state = { status: "preparing", step }; })
			.then(settle, error => {
				console.error("Failed to prepare karaoke track", error);
				settle({ status: "unavailable", reason: "failed" });
			});
		return job.state;
	}

	/** The file behind a track's media URL, or undefined when it is not (or no longer) there. */
	async function mediaFile(key: string, part: string): Promise<string | undefined> {
		if (!/^[0-9a-f]{64}$/.test(key) || !/^(video|instrumental)$/.test(part)) return undefined;
		const name = (await readdir(deps.cacheDirectory).catch(() => [])).find(file => file.startsWith(`${key}.${part}.`) && !/\.(part|ytdl|json)$/.test(file));
		return name ? join(deps.cacheDirectory, name) : undefined;
	}

	return { stateFor, mediaFile };
}

const positive = (value: string | undefined, fallback: number) => Math.max(1, Math.floor(Number(value)) || fallback);
const lookups = createLimiter(positive(process.env.SIDE_A_MAX_LOOKUPS, 3));
const transfers = createLimiter(positive(process.env.SIDE_A_MAX_KARAOKE_DOWNLOADS, 2));

export const karaokeCacheDirectory = () => process.env.SIDE_A_KARAOKE_CACHE ?? join(tmpdir(), "side-a-karaoke-cache");

const liveDeps = (): KaraokeDeps => ({
	cacheDirectory: karaokeCacheDirectory(),
	searchVideos: query => lookups.run(`search:${query}`, () => execute(
		ytDlpPath,
		["--flat-playlist", "--dump-json", "--no-warnings", "--", `ytsearch8:${query}`],
		{ maxBuffer: 10 * 1024 * 1024, timeout: 30_000 },
	)).then(({ stdout }) => parseSearchOutput(stdout)),
	downloadVideo: (candidate, prefix) => transfers.run(`video:${candidate.id}`, async () => {
		await execute(ytDlpPath, [
			"--no-playlist", "--no-warnings",
			// One file with picture and sound together: no ffmpeg needed to merge streams.
			"--format", "b[ext=mp4][height<=720]/b[height<=720]/b",
			"--output", `${prefix}.%(ext)s`,
			"--", candidate.url,
		], { maxBuffer: 10 * 1024 * 1024, timeout: 300_000 });
		const directory = prefix.slice(0, prefix.lastIndexOf("/"));
		const base = prefix.slice(prefix.lastIndexOf("/") + 1);
		const file = (await readdir(directory)).find(name => name.startsWith(`${base}.`) && !/\.(part|ytdl)$/.test(name));
		if (!file || !(await stat(join(directory, file))).size) throw new Error("yt-dlp produced no video file");
		return join(directory, file);
	}),
});

let resolver: ReturnType<typeof createKaraokeResolver> | undefined;
/** The shared resolver, created on first use so configuration is read at run time. */
export const karaoke = () => resolver ??= createKaraokeResolver(liveDeps());
