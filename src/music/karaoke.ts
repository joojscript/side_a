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
