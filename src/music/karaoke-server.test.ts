import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createKaraokeResolver, karaokeKey, type KaraokeDeps } from "./karaoke-server";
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
	const calls = { searches: [] as string[], downloads: 0 };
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

	it("only serves known parts of well-formed ids", async () => {
		const { resolver } = await setup();
		await settle(resolver);
		expect(await resolver.mediaFile("../../etc/passwd", "video")).toBeUndefined();
		expect(await resolver.mediaFile(karaokeKey(query), "../video")).toBeUndefined();
		expect(await resolver.mediaFile(karaokeKey(query), "instrumental")).toBeUndefined();
	});
});
