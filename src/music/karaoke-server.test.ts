import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createKaraokeResolver, fileChoiceStore, karaokeKey, type KaraokeDeps } from "./karaoke-server";
import type { KaraokeState } from "./karaoke";
import type { VideoCandidate } from "./karaoke-search";

const directories: string[] = [];
afterEach(async () => {
	await Promise.all(directories.splice(0).map(directory => rm(directory, { recursive: true, force: true })));
});

const query = { title: "Don't Stop Believin'", artist: "Journey", duration: 251 };
const candidate = (title: string, channel = "Karaoke Version"): VideoCandidate => ({
	id: "abcdefghijk", title, channel, duration: 250, url: "https://www.youtube.com/watch?v=abcdefghijk",
});

async function setup(overrides: Partial<KaraokeDeps> = {}) {
	const cacheDirectory = await mkdtemp(join(tmpdir(), "side-a-karaoke-cache-"));
	directories.push(cacheDirectory);
	const calls = { searches: [] as string[], downloads: 0, audioDownloads: 0 };
	let clock = 0;
	const deps: KaraokeDeps = {
		cacheDirectory,
		now: () => clock,
		searchVideos: async text => { calls.searches.push(text); return [candidate("Journey - Don't Stop Believin' (Karaoke Version)")]; },
		downloadVideo: async (_candidate, prefix) => {
			calls.downloads += 1;
			await writeFile(`${prefix}.mp4`, "video");
			return `${prefix}.mp4`;
		},
		downloadAudio: async (_candidate, prefix) => {
			calls.audioDownloads += 1;
			await writeFile(`${prefix}.m4a`, "audio");
			return `${prefix}.m4a`;
		},
		findLyrics: async () => ({ synced: [1, 2, 3, 4].map(time => ({ time, text: `line ${time}` })) }),
		...overrides,
	};
	return { resolver: createKaraokeResolver(deps), calls, cacheDirectory, advance: (ms: number) => { clock += ms; } };
}

async function settle(resolver: ReturnType<typeof createKaraokeResolver>): Promise<KaraokeState> {
	for (let attempt = 0; attempt < 50; attempt += 1) {
		const state = resolver.stateFor(query);
		if (state.status !== "preparing") return state;
		await new Promise(resolve => setTimeout(resolve, 5));
	}
	throw new Error("The karaoke track never settled");
}

describe("karaoke resolver", () => {
	it("starts preparing on the first call and serves a karaoke video once it is downloaded", async () => {
		const { resolver, calls } = await setup();
		expect(resolver.stateFor(query)).toEqual({ status: "preparing", step: "searching" });

		const state = await settle(resolver);
		expect(state).toMatchObject({
			status: "ready",
			track: { kind: "video", origin: "youtube-karaoke", channel: "Karaoke Version", mediaUrl: `/api/karaoke-media?id=${karaokeKey(query)}&part=video` },
		});
		expect(calls.searches).toEqual(["Journey Don't Stop Believin' karaoke"]);
		expect(await resolver.mediaFile(karaokeKey(query), "video")).toMatch(/\.video\.mp4$/);
	});

	it("shares one job between repeated calls", async () => {
		const { resolver, calls } = await setup();
		resolver.stateFor(query);
		resolver.stateFor(query);
		await settle(resolver);
		expect(calls.searches).toHaveLength(1);
		expect(calls.downloads).toBe(1);
	});

	it("reuses a finished download from disk in a new session", async () => {
		const first = await setup();
		await settle(first.resolver);

		const second = createKaraokeResolver({
			cacheDirectory: first.cacheDirectory,
			searchVideos: async () => { throw new Error("must not search"); },
			downloadVideo: async () => { throw new Error("must not download"); },
			downloadAudio: async () => { throw new Error("must not download"); },
			findLyrics: async () => null,
		});
		expect((await settle(second)).status).toBe("ready");
	});

	it("reports no source when no search result is believable, and retries only much later", async () => {
		const { resolver, calls, advance } = await setup({ searchVideos: async () => [candidate("Journey - Don't Stop Believin' (Official Video)", "Journey")] });
		expect(await settle(resolver)).toEqual({ status: "unavailable", reason: "no-source" });
		expect(calls.downloads).toBe(0);

		advance(5 * 60_000);
		expect(resolver.stateFor(query).status).toBe("unavailable");
		advance(2 * 60 * 60_000);
		expect(resolver.stateFor(query).status).toBe("preparing");
	});

	it("reports a failure when yt-dlp breaks, and retries after a short wait", async () => {
		let broken = true;
		const { resolver, advance } = await setup({
			searchVideos: async () => {
				if (broken) throw new Error("yt-dlp exploded");
				return [candidate("Journey - Don't Stop Believin' (Karaoke Version)")];
			},
		});
		expect(await settle(resolver)).toEqual({ status: "unavailable", reason: "failed" });
		broken = false;
		advance(61_000);
		expect((await settle(resolver)).status).toBe("ready");
	});

	describe("building a track when no karaoke video exists", () => {
		const instrumental = (overrides: Partial<VideoCandidate> = {}): VideoCandidate =>
			({ ...candidate("Journey - Don't Stop Believin' (Instrumental)", "Some Band"), id: "instrumental1", duration: 251, ...overrides });
		const searchWith = (...instrumentals: VideoCandidate[]) => async (text: string) => text.endsWith("instrumental") ? instrumentals : [];

		it("pairs a same-length instrumental with timed lyrics", async () => {
			const { resolver, calls } = await setup({ searchVideos: searchWith(instrumental()) });
			const state = await settle(resolver);
			expect(state).toMatchObject({ status: "ready", track: { kind: "built", origin: "youtube-instrumental", mediaUrl: `/api/karaoke-media?id=${karaokeKey(query)}&part=instrumental` } });
			expect(calls.audioDownloads).toBe(1);
			expect(await resolver.mediaFile(karaokeKey(query), "instrumental")).toMatch(/\.instrumental\.m4a$/);
		});

		it("falls back to the instrumental when the karaoke video cannot be downloaded", async () => {
			const { resolver } = await setup({
				searchVideos: async text => text.endsWith("instrumental") ? [instrumental()] : [candidate("Journey - Don't Stop Believin' (Karaoke Version)")],
				downloadVideo: async () => { throw new Error("video unavailable"); },
			});
			expect(await settle(resolver)).toMatchObject({ status: "ready", track: { kind: "built" } });
		});

		it("does not use an instrumental whose length differs, since the lyric timings would drift", async () => {
			const { resolver, calls } = await setup({ searchVideos: searchWith(instrumental({ duration: 290 })) });
			expect(await settle(resolver)).toEqual({ status: "unavailable", reason: "no-source" });
			expect(calls.audioDownloads).toBe(0);
		});

		it("gives up without searching for an instrumental when the song has no timed lyrics", async () => {
			const { resolver, calls } = await setup({ searchVideos: searchWith(instrumental()), findLyrics: async () => ({ plain: "words only" }) });
			expect(await settle(resolver)).toEqual({ status: "unavailable", reason: "no-source" });
			expect(calls.audioDownloads).toBe(0);
		});
	});

	describe("separating vocals as a last resort", () => {
		const noSources = async () => [];

		it("builds the accompaniment from the song itself when nothing can be downloaded", async () => {
			const steps: string[] = [];
			const { resolver } = await setup({
				searchVideos: noSources,
				separate: async (_song, prefix, report) => {
					report("original");
					report("separating");
					steps.push("ran");
					await writeFile(`${prefix}.wav`, "wav");
					return `${prefix}.wav`;
				},
			});
			expect(await settle(resolver)).toMatchObject({ status: "ready", track: { kind: "built", origin: "separated" } });
			expect(steps).toEqual(["ran"]);
			expect(await resolver.mediaFile(karaokeKey(query), "instrumental")).toMatch(/\.instrumental\.wav$/);
		});

		it("does not separate without timed lyrics to sing from", async () => {
			let ran = false;
			const { resolver } = await setup({ searchVideos: noSources, findLyrics: async () => null, separate: async () => { ran = true; return ""; } });
			expect(await settle(resolver)).toEqual({ status: "unavailable", reason: "no-source" });
			expect(ran).toBe(false);
		});

		it("reports no source when separation fails", async () => {
			const { resolver } = await setup({ searchVideos: noSources, separate: async () => { throw new Error("demucs crashed"); } });
			expect(await settle(resolver)).toEqual({ status: "unavailable", reason: "no-source" });
		});
	});

	describe("choosing a version", () => {
		const good = (id: string, channel: string) => ({ ...candidate("Journey - Don't Stop Believin' (Karaoke Version)", channel), id });
		const piano = { ...candidate("Journey - Don't Stop Believin' (Karaoke Piano)", "Piano Karaoke"), id: "pianopiano1" };
		const results = [good("firstfirst1", "Sing King"), good("secondsecon", "KaraFun Karaoke"), piano];
		const downloads = (log: string[]) => async (found: VideoCandidate, prefix: string) => {
			log.push(found.id);
			await writeFile(`${prefix}.mp4`, found.id);
			return `${prefix}.mp4`;
		};

		it("lists believable versions first and the excluded ones with their reason", async () => {
			const { resolver } = await setup({ searchVideos: async () => results });
			const { versions, chosen } = await resolver.versions(query);
			expect(chosen).toBeUndefined();
			expect(versions.map(version => version.id)).toEqual(["firstfirst1", "secondsecon", "pianopiano1"]);
			expect(versions.at(-1)).toMatchObject({ excluded: "piano", confidence: 0 });
		});

		it("plays the version a person picked, even one the filter ruled out, and remembers it", async () => {
			const log: string[] = [];
			const { resolver, cacheDirectory } = await setup({ searchVideos: async () => results, downloadVideo: downloads(log) });
			expect(await resolver.choose(query, "pianopiano1")).toBe(true);
			const state = await settle(resolver);
			expect(state).toMatchObject({ status: "ready", track: { kind: "video", sourceId: "pianopiano1", chosen: true } });
			expect(log).toEqual(["pianopiano1"]);
			expect(await readFile(join(cacheDirectory, `${karaokeKey(query)}.video.mp4`), "utf8")).toBe("pianopiano1");
			expect((await resolver.versions(query)).chosen).toBe("pianopiano1");
		});

		it("replaces a track that is already prepared when another version is picked", async () => {
			const log: string[] = [];
			const { resolver, cacheDirectory } = await setup({ searchVideos: async () => results, downloadVideo: downloads(log) });
			expect(await settle(resolver)).toMatchObject({ track: { sourceId: "firstfirst1" } });

			await resolver.choose(query, "secondsecon");
			expect(await settle(resolver)).toMatchObject({ status: "ready", track: { sourceId: "secondsecon", chosen: true } });
			expect(await readFile(join(cacheDirectory, `${karaokeKey(query)}.video.mp4`), "utf8")).toBe("secondsecon");
			expect(log).toEqual(["firstfirst1", "secondsecon"]);
		});

		it("goes back to the automatic pick when the choice is cleared", async () => {
			const { resolver } = await setup({ searchVideos: async () => results });
			await resolver.choose(query, "secondsecon");
			await settle(resolver);
			await resolver.choose(query, undefined);
			expect(await settle(resolver)).toMatchObject({ status: "ready", track: { sourceId: "firstfirst1" } });
		});

		it("refuses a version that was not found for the song", async () => {
			const { resolver } = await setup({ searchVideos: async () => results });
			expect(await resolver.choose(query, "notinsearch")).toBe(false);
			expect((await resolver.versions(query)).chosen).toBeUndefined();
		});

		it("keeps picks across restarts in a file", async () => {
			const { cacheDirectory } = await setup();
			const path = join(cacheDirectory, "choices.json");
			await fileChoiceStore(path).set("key", piano);
			expect(await fileChoiceStore(path).get("key")).toMatchObject({ id: "pianopiano1" });
			await fileChoiceStore(path).set("key", undefined);
			expect(await fileChoiceStore(path).get("key")).toBeUndefined();
		});
	});

	it("only serves known parts of well-formed ids", async () => {
		const { resolver } = await setup();
		await settle(resolver);
		expect(await resolver.mediaFile("../../etc/passwd", "video")).toBeUndefined();
		expect(await resolver.mediaFile(karaokeKey(query), "../video")).toBeUndefined();
		expect(await resolver.mediaFile(karaokeKey(query), "instrumental")).toBeUndefined();
	});
});
