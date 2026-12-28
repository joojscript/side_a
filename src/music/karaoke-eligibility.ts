import type { CatalogStore } from "./catalog-store";
import { hasSyncedLines } from "./karaoke";
import type { Lyrics, LyricsQuery } from "./lyrics";

export type LyricsLookup = (query: LyricsQuery) => Promise<Lyrics | null>;

export type EligibilityOptions = {
	/** A song found lacking synced lyrics is checked again after this long. */
	retryAfterMs?: number;
	intervalMs?: number;
	now?: () => number;
	sleep?: (ms: number) => Promise<void>;
	onError?: (error: unknown) => void;
};

export const KARAOKE_RETRY_AFTER_MS = 7 * 24 * 60 * 60 * 1000;
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export const pendingKaraokeCount = (store: CatalogStore, retryAfterMs = KARAOKE_RETRY_AFTER_MS, now = Date.now()) =>
	store.pendingKaraoke(now - retryAfterMs).length;

/**
 * Decides which online songs belong in the karaoke list: those with timed
 * lyrics, because those can always be turned into a karaoke track. Saves as it
 * goes and stops at the first provider failure, leaving the rest pending.
 */
export async function scanKaraokeEligibility(
	store: CatalogStore,
	lookup: LyricsLookup,
	{ retryAfterMs = KARAOKE_RETRY_AFTER_MS, intervalMs = 400, now = Date.now, sleep = wait, onError }: EligibilityOptions = {},
): Promise<{ processed: number; failed: boolean }> {
	const pending = store.pendingKaraoke(now() - retryAfterMs);
	let processed = 0;
	let failed = false;
	for (const song of pending) {
		try {
			const lyrics = await lookup({ title: song.title, artist: song.artist, album: song.album, duration: song.duration || undefined });
			store.setKaraokeCapable(song.id, hasSyncedLines(lyrics), now());
			processed += 1;
			if (processed % 5 === 0) await store.save();
		} catch (error) {
			failed = true;
			onError?.(error);
			break;
		}
		await sleep(intervalMs);
	}
	if (processed) await store.save();
	return { processed, failed };
}
