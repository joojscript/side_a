import { lyricsFromRecord, type Lyrics, type LyricsQuery } from "./lyrics";

const LRCLIB = "https://lrclib.net/api";
const HEADERS = { "User-Agent": "TheSideA/1.0 (desktop jukebox)", Accept: "application/json" };
const found = new Map<string, Lyrics | null>();

type LrclibRecord = { plainLyrics?: unknown; syncedLyrics?: unknown; instrumental?: unknown; duration?: number };

async function getJson(url: string, fetcher: typeof fetch): Promise<unknown | undefined> {
	const response = await fetcher(url, { headers: HEADERS, signal: AbortSignal.timeout(6000) });
	if (response.status === 404) return undefined;
	if (!response.ok) throw new Error(`LRCLIB responded ${response.status}`);
	return response.json();
}

/** Looks the song up on LRCLIB: an exact match first, then the closest search hit. */
export async function findLyrics(query: LyricsQuery, fetcher: typeof fetch = fetch): Promise<Lyrics | null> {
	const key = JSON.stringify([query.title, query.artist, query.album ?? "", Math.round(query.duration ?? 0)]).toLowerCase();
	if (found.has(key)) return found.get(key) ?? null;

	let result: Lyrics | undefined;
	if (query.artist && query.duration) {
		const exact = new URLSearchParams({ track_name: query.title, artist_name: query.artist, duration: String(Math.round(query.duration)) });
		if (query.album) exact.set("album_name", query.album);
		const record = (await getJson(`${LRCLIB}/get?${exact}`, fetcher)) as LrclibRecord | undefined;
		if (record) result = lyricsFromRecord(record);
	}
	if (!result) {
		const search = new URLSearchParams({ track_name: query.title });
		if (query.artist) search.set("artist_name", query.artist);
		const hits = (await getJson(`${LRCLIB}/search?${search}`, fetcher)) as LrclibRecord[] | undefined;
		const ranked = (Array.isArray(hits) ? hits : [])
			.map((hit) => ({ lyrics: lyricsFromRecord(hit), gap: query.duration && hit.duration ? Math.abs(hit.duration - query.duration) : 0 }))
			// A hit more than 10 seconds off is almost certainly another recording.
			.filter((hit): hit is { lyrics: Lyrics; gap: number } => Boolean(hit.lyrics) && hit.gap <= 10)
			.sort((a, b) => Number(Boolean(b.lyrics.synced)) - Number(Boolean(a.lyrics.synced)) || a.gap - b.gap);
		result = ranked[0]?.lyrics;
	}

	if (found.size > 200) found.delete(found.keys().next().value!);
	found.set(key, result ?? null);
	return result ?? null;
}
