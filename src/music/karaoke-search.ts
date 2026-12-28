/** One YouTube search result, before it is trusted as a karaoke or instrumental source. */
export type VideoCandidate = {
	id: string;
	title: string;
	channel: string;
	/** Seconds, when the search result reports it. */
	duration?: number;
	url: string;
};

export type CandidateKind = "karaoke" | "instrumental";

export type SongInfo = { title: string; artist: string; duration?: number };

/** Channels that publish proper karaoke tracks, so a match from them is more believable. */
const TRUSTED_CHANNELS = ["sing king", "karaoke version", "karafun", "zoom karaoke", "karaoke channel", "singking", "stingray karaoke", "sing2piano"];

const KIND_WORDS: Record<CandidateKind, RegExp> = {
	karaoke: /\b(karaoke|karaoque|karaokê|sing ?along|lyrics? on screen)\b/,
	instrumental: /\b(instrumental|backing track|no vocals?|without vocals?|vocals? removed|minus one)\b/,
};

/** Versions that are not the original recording, whatever they claim to be. */
const REJECTED = /\b(cover|covered by|live|tribute|reaction|remix|slowed|sped up|nightcore|8d|tutorial|lesson|piano version|acoustic|parody|mashup|reverb)\b/;

export const MIN_CONFIDENCE = 0.7;

const normalize = (value: string) =>
	value
		.normalize("NFKD")
		.replace(/[\u0300-\u036f]/g, "")
		.toLowerCase()
		.replace(/&/g, " and ")
		.replace(/[^\p{L}\p{N}]+/gu, " ")
		.trim();

const containsPhrase = (haystack: string, phrase: string) => Boolean(phrase) && ` ${haystack} `.includes(` ${phrase} `);

/** The title without a trailing "(feat. …)" or "(Remastered …)" decoration, which karaoke uploads usually drop. */
const coreTitle = (title: string) => normalize(title.replace(/[([][^)\]]*[)\]]/g, " ").replace(/\s[-–]\s.*$/, ""));

/**
 * How likely a search result is to be the wanted kind of track for this song,
 * from 0 (not it) to 1. Every rule exists because a real search returns covers,
 * live takes, tutorials and other songs with the same title.
 */
export function scoreCandidate(candidate: VideoCandidate, song: SongInfo, kind: CandidateKind): number {
	const title = normalize(candidate.title);
	const channel = normalize(candidate.channel);
	const wanted = coreTitle(song.title);
	if (!wanted || !containsPhrase(title, wanted)) return 0;

	const trusted = TRUSTED_CHANNELS.some((name) => channel.includes(name));
	const hasKind = KIND_WORDS[kind].test(title) || (kind === "karaoke" && trusted);
	if (!hasKind) return 0;

	// Words such as "live" only disqualify a video when the song's own title does not use them.
	const own = normalize(`${song.title} ${song.artist}`);
	const rejected = REJECTED.exec(title);
	if (rejected && !own.includes(rejected[1])) return 0;

	let score = 0.4;
	const artist = normalize(song.artist);
	if (artist && (containsPhrase(title, artist) || containsPhrase(channel, artist))) score += 0.2;
	else if (!trusted) score -= 0.1;
	if (trusted) score += 0.2;

	if (song.duration && candidate.duration) {
		const gap = Math.abs(candidate.duration - song.duration) / song.duration;
		if (gap > 0.25) return 0;
		score += gap <= 0.05 ? 0.25 : gap <= 0.12 ? 0.1 : -0.1;
	}
	return Math.max(0, Math.min(1, Number(score.toFixed(2))));
}

/** The best believable candidate, or undefined when none clears the confidence bar. */
export function pickBest(
	candidates: readonly VideoCandidate[],
	song: SongInfo,
	kind: CandidateKind,
	minimum = MIN_CONFIDENCE,
): { candidate: VideoCandidate; confidence: number } | undefined {
	const ranked = candidates
		.map((candidate) => ({ candidate, confidence: scoreCandidate(candidate, song, kind) }))
		.filter((entry) => entry.confidence >= minimum)
		.sort((a, b) => b.confidence - a.confidence);
	return ranked[0];
}

export const searchQuery = (song: SongInfo, kind: CandidateKind) =>
	`${song.artist} ${song.title} ${kind === "karaoke" ? "karaoke" : "instrumental"}`.replace(/\s+/g, " ").trim();

type FlatEntry = {
	id?: unknown;
	title?: unknown;
	channel?: unknown;
	uploader?: unknown;
	duration?: unknown;
	url?: unknown;
	webpage_url?: unknown;
};

/** Reads the one-JSON-object-per-line output of `yt-dlp --flat-playlist --dump-json`. */
export function parseSearchOutput(stdout: string): VideoCandidate[] {
	const candidates: VideoCandidate[] = [];
	for (const line of stdout.split("\n")) {
		if (!line.trim()) continue;
		let entry: FlatEntry;
		try {
			entry = JSON.parse(line) as FlatEntry;
		} catch {
			continue;
		}
		if (typeof entry.id !== "string" || !/^[\w-]{6,20}$/.test(entry.id) || typeof entry.title !== "string") continue;
		candidates.push({
			id: entry.id,
			title: entry.title,
			channel: typeof entry.channel === "string" ? entry.channel : typeof entry.uploader === "string" ? entry.uploader : "",
			duration: typeof entry.duration === "number" && entry.duration > 0 ? entry.duration : undefined,
			// Always rebuilt from the id: a search result's own URL is never trusted.
			url: `https://www.youtube.com/watch?v=${entry.id}`,
		});
	}
	return candidates;
}
