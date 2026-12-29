export type LyricLine = { time: number; text: string }

/** Lyrics for one song: timed lines when the provider has them, plain text otherwise. */
export type Lyrics = {
	synced?: LyricLine[];
	plain?: string;
	instrumental?: boolean;
};

export type LyricsQuery = {
	title: string;
	artist: string;
	album?: string;
	duration?: number;
};

const TIMESTAMP = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g;

/** Parses LRC text ("[01:23.45] line") into time-ordered lines. Metadata tags are ignored. */
export function parseSyncedLyrics(lrc: string): LyricLine[] {
	const lines: LyricLine[] = [];
	for (const raw of lrc.split(/\r?\n/)) {
		const stamps = [...raw.matchAll(TIMESTAMP)];
		if (!stamps.length) continue;
		const text = raw.replace(TIMESTAMP, "").trim();
		for (const [, minutes, seconds, fraction] of stamps) {
			const time = Number(minutes) * 60 + Number(seconds) + (fraction ? Number(`0.${fraction}`) : 0);
			lines.push({ time, text });
		}
	}
	return lines.sort((a, b) => a.time - b.time);
}

/** The lyrics as unfollowed text: the provider's plain version, or the timed lines without their times. */
export function plainLyricsText(lyrics: Lyrics): string {
	if (lyrics.plain) return lyrics.plain;
	return (lyrics.synced ?? []).map((line) => line.text).join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** Index of the line being sung at `elapsed` seconds, or -1 before the first line. */
export function activeLyricIndex(lines: readonly LyricLine[], elapsed: number): number {
	let low = 0;
	let high = lines.length - 1;
	let found = -1;
	while (low <= high) {
		const middle = (low + high) >> 1;
		if (lines[middle].time <= elapsed) {
			found = middle;
			low = middle + 1;
		} else high = middle - 1;
	}
	return found;
}

/** Normalizes a provider payload; returns undefined when it carries no usable lyrics. */
export function lyricsFromRecord(record: {
	plainLyrics?: unknown;
	syncedLyrics?: unknown;
	instrumental?: unknown;
}): Lyrics | undefined {
	const synced = typeof record.syncedLyrics === "string" ? parseSyncedLyrics(record.syncedLyrics) : [];
	const plain = typeof record.plainLyrics === "string" ? record.plainLyrics.trim() : "";
	if (synced.some((line) => line.text)) return { synced, plain: plain || undefined };
	if (plain) return { plain };
	if (record.instrumental === true) return { instrumental: true };
	return undefined;
}

const cache = new Map<string, Promise<Lyrics | null>>();

/** Browser client for the lyrics route. Resolves to null when none are available. */
export function loadLyrics(query: LyricsQuery): Promise<Lyrics | null> {
	const key = JSON.stringify([query.title, query.artist, query.album ?? "", Math.round(query.duration ?? 0)]);
	const cached = cache.get(key);
	if (cached) return cached;
	const params = new URLSearchParams({ title: query.title, artist: query.artist });
	if (query.album) params.set("album", query.album);
	if (query.duration) params.set("duration", String(Math.round(query.duration)));
	const request = fetch(`/api/lyrics?${params}`)
		.then(async (response) => {
			if (response.status === 404) return null;
			if (!response.ok) throw new Error(`Lyrics request failed (${response.status})`);
			return (await response.json()) as Lyrics;
		})
		.catch((error) => {
			cache.delete(key); // transient failures may succeed next time
			throw error;
		});
	cache.set(key, request);
	return request;
}
