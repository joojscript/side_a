import type { LyricWindow } from "../jukebox/scoring";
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
	/** Length of the source video, in seconds, when known. */
	duration?: number;
	/** The YouTube video id, which a person's choice of version is matched against. */
	sourceId?: string;
	confidence?: number;
	/** A person picked this version instead of the automatic best match. */
	chosen?: boolean;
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

/** One karaoke version of a song that a person can pick. */
export type KaraokeVersion = {
	id: string;
	title: string;
	channel: string;
	duration?: number;
	/** 0 to 1; how sure we are this is the song as people know it. */
	confidence: number;
	/** Why the filter ruled it out (a piano or jazz re-arrangement, a live take…), when it did. */
	excluded?: string;
};

export type KaraokeVersions = { versions: KaraokeVersion[]; chosen?: string };

/** The karaoke versions found for a song, best first, and which one (if any) a person picked. */
export async function loadKaraokeVersions(query: KaraokeQuery, signal?: AbortSignal): Promise<KaraokeVersions> {
	const params = new URLSearchParams({ title: query.title, artist: query.artist });
	if (query.duration) params.set("duration", String(Math.round(query.duration)));
	const response = await fetch(`/api/karaoke-versions?${params}`, { cache: "no-store", signal });
	if (!response.ok) throw new Error(`Karaoke versions request failed (${response.status})`);
	return (await response.json()) as KaraokeVersions;
}

/** Remembers which version to use for a song; `undefined` goes back to the automatic best match. */
export async function chooseKaraokeVersion(query: KaraokeQuery, id: string | undefined): Promise<void> {
	const response = await fetch("/api/karaoke-choice", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ title: query.title, artist: query.artist, duration: query.duration, id: id ?? null }),
	});
	if (!response.ok) throw new Error(`Choosing a karaoke version failed (${response.status})`);
}

/**
 * Whether the song's timed lyrics line up with this track. An instrumental or
 * separated track is the original recording; a karaoke video is somebody's
 * re-creation, so it only lines up when it is (nearly) the same length.
 */
export function lyricsFitTrack(track: Pick<KaraokeTrack, "kind" | "duration">, songDuration: number | undefined): boolean {
	if (track.kind === "built") return true;
	if (!track.duration || !songDuration) return false;
	return Math.abs(track.duration - songDuration) / songDuration <= 0.02;
}
