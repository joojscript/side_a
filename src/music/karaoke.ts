import type { LyricWindow } from "../jukebox/audio-engine";
import type { LyricLine } from "./lyrics";

export type { LyricWindow };

/** A line is never expected to last longer than this, so instrumental breaks are not scored as silence. */
const MAX_LINE_SECONDS = 10;
const LAST_LINE_SECONDS = 5;

/**
 * Turns timed lyrics into the windows the scoring engine listens against: each
 * sung line runs until the next line starts. Blank lines mark instrumental
 * breaks; they end the previous window but are not scored themselves.
 */
export function lyricWindowsFromSynced(lines: readonly LyricLine[], duration?: number): LyricWindow[] {
	const windows: LyricWindow[] = [];
	lines.forEach((line, index) => {
		if (!line.text.trim()) return;
		const next = lines[index + 1]?.time;
		const end = Math.min(next ?? line.time + LAST_LINE_SECONDS, line.time + MAX_LINE_SECONDS, duration || Infinity);
		if (end > line.time) windows.push({ start: line.time, end, text: line.text.trim() });
	});
	return windows;
}

/** Whether lyrics are timed well enough to build a karaoke track from. */
export const hasSyncedLines = (lyrics: { synced?: readonly LyricLine[] } | null | undefined): boolean =>
	(lyrics?.synced?.filter((line) => line.text.trim()).length ?? 0) >= 4;

/** What the resolver is doing while a karaoke track is being prepared. */
export type KaraokeStep = "searching" | "downloading" | "lyrics" | "instrumental" | "original" | "separating";

/** Where the sung-along audio came from, best source first. */
export type KaraokeOrigin = "youtube-karaoke" | "youtube-instrumental" | "separated";

export type KaraokeTrack = {
	/** `video` carries its own on-screen lyrics; `built` is audio to sing over with our own lyrics. */
	kind: "video" | "built";
	origin: KaraokeOrigin;
	mediaUrl: string;
	/** The YouTube video the track came from, when it came from one. */
	sourceTitle?: string;
	channel?: string;
	confidence?: number;
};

export type KaraokeState =
	| { status: "preparing"; step: KaraokeStep }
	| { status: "ready"; track: KaraokeTrack }
	| { status: "unavailable"; reason: "no-source" | "failed" };

export type KaraokeQuery = { title: string; artist: string; album?: string; duration?: number };

/** Asks the server for the song's karaoke track; it keeps preparing in the background until `ready` or `unavailable`. */
export async function loadKaraokeState(query: KaraokeQuery, signal?: AbortSignal): Promise<KaraokeState> {
	const params = new URLSearchParams({ title: query.title, artist: query.artist });
	if (query.album) params.set("album", query.album);
	if (query.duration) params.set("duration", String(Math.round(query.duration)));
	const response = await fetch(`/api/karaoke?${params}`, { cache: "no-store", signal });
	if (!response.ok) throw new Error(`Karaoke request failed (${response.status})`);
	return (await response.json()) as KaraokeState;
}
