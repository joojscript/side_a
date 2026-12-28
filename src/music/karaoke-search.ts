/** One YouTube search result, before it is trusted as a karaoke or instrumental source. */
export type VideoCandidate = {
	id: string;
	title: string;
	channel: string;
	/** Seconds, when the search result reports it. */
	duration?: number;
	/** How often it was watched; only used to break ties between equally convincing uploads. */
	views?: number;
	url: string;
};

export type CandidateKind = "karaoke" | "instrumental";

export type SongInfo = { title: string; artist: string; duration?: number };

/** Channels that publish proper studio-recreated karaoke tracks, so a match from them is more believable. */
const TRUSTED_CHANNELS = ["sing king", "karaoke version", "karafun", "zoom karaoke", "karaoke channel", "singking", "stingray karaoke", "sing2karaoke"];

const KIND_WORDS: Record<CandidateKind, RegExp> = {
	karaoke: /\b(karaoke|karaoque|karaokê|sing ?along|lyrics? on screen)\b/,
	instrumental: /\b(instrumental|backing track|no vocals?|without vocals?|vocals? removed|minus one)\b/,
};

/**
 * Why a result is not the wanted track. The first group are other recordings of
 * the song; the second are re-arrangements (a piano or jazz "karaoke") that
 * are not how people know the song; the third are not the recording's own key.
 */
export type ExclusionTag =
	| "cover" | "live" | "tribute" | "reaction" | "remix" | "tutorial" | "parody" | "slowed" | "sped"
	| "piano" | "acoustic" | "instrument" | "orchestral" | "genre" | "acapella" | "key";

const EXCLUSIONS: Array<[ExclusionTag, RegExp]> = [
	["cover", /\b(cover|covered by)\b/],
	["live", /\blive\b/],
	["tribute", /\btribute\b/],
	["reaction", /\breaction\b/],
	["remix", /\b(remix|mashup|nightcore|8d|reverb|lofi|lo fi)\b/],
	["tutorial", /\b(tutorial|lesson)\b/],
	["parody", /\bparody\b/],
	["slowed", /\b(slowed|slow version|slower)\b/],
	["sped", /\b(sped up|speed up|fast version|faster)\b/],
	["piano", /\bpiano\b/],
	["acoustic", /\b(acoustic|unplugged|stripped)\b/],
	["instrument", /\b(guitar|ukulele|violin|cello|harp|flute|saxophone|organ|synth|upright bass)\b/],
	["orchestral", /\b(orchestra|orchestral|symphonic|string quartet|strings)\b/],
	["genre", /\b(jazz|bossa nova|swing|reggae|salsa|metal|punk|edm|dubstep|trap|rock version|pop version|country version|ballad version|reimagined)\b/],
	["acapella", /\b(a cappella|acapella)\b/],
	// A transposed backing track no longer sounds like the song people know.
	["key", /\b(lower|higher|male|female|man|woman) key\b|\btransposed\b|(?:^|[\s(\[])[+-] ?\d+ ?(?:st|semitones?|keys?|half steps?)\b/],
];

const ORIGINAL_MARKERS = /\b(original (version|key|artist|track|recording|arrangement)|official karaoke)\b/;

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

/**
 * Like `containsPhrase`, but a long final word may continue ("Believin'" is
 * uploaded as "Believing"): uploaders spell dropped letters their own way.
 */
const containsTitle = (haystack: string, phrase: string) => {
	if (containsPhrase(haystack, phrase)) return true;
	const last = phrase.split(" ").at(-1) ?? "";
	return last.length >= 6 && ` ${haystack}`.includes(` ${phrase}`);
};

/** The title without a trailing "(feat. …)" or "(Remastered …)" decoration, which karaoke uploads usually drop. */
const coreTitle = (title: string) => normalize(title.replace(/[([][^)\]]*[)\]]/g, " ").replace(/\s[-–]\s.*$/, ""));

export type ScoreOptions = {
	/** The furthest a video's length may be from the song's, as a fraction of it. */
	maxGap?: number;
	/** Reject candidates whose length cannot be compared. */
	requireDuration?: boolean;
};

export type Assessment = {
	/** 0 (not it) to 1. */
	confidence: number;
	/** Unclamped, so equally convincing candidates still have an order. */
	raw: number;
	/** The candidate is about this song and of the wanted kind, whether or not it was excluded. */
	relevant: boolean;
	/** Why a relevant candidate was ruled out, when it was. */
	excluded?: ExclusionTag;
};

const NOT_IT: Assessment = { confidence: 0, raw: 0, relevant: false };

/**
 * How likely a search result is to be the wanted kind of track for this song.
 * Every rule exists because a real search returns covers, live takes, piano
 * "karaoke", tutorials and other songs with the same title.
 */
export function assessCandidate(candidate: VideoCandidate, song: SongInfo, kind: CandidateKind, { maxGap = 0.25, requireDuration = false }: ScoreOptions = {}): Assessment {
	const title = normalize(candidate.title);
	const channel = normalize(candidate.channel);
	const wanted = coreTitle(song.title);
	if (!wanted || !containsTitle(title, wanted)) return NOT_IT;

	const trusted = TRUSTED_CHANNELS.some((name) => channel.includes(name));
	if (!(KIND_WORDS[kind].test(title) || (kind === "karaoke" && trusted))) return NOT_IT;

	// A word only disqualifies a video when the song's own title or artist does not use it.
	const own = normalize(`${song.title} ${song.artist}`);
	// Punctuation is stripped for matching, but "-2 semitones" needs its sign.
	const written = candidate.title.toLowerCase();
	for (const [tag, pattern] of EXCLUSIONS) {
		const found = pattern.test(`${title} ${channel}`) || (tag === "key" && pattern.test(written));
		if (found && !pattern.test(own)) return { ...NOT_IT, relevant: true, excluded: tag };
	}

	let score = 0.4;
	const artist = normalize(song.artist);
	if (artist && (containsPhrase(title, artist) || containsPhrase(channel, artist))) score += 0.2;
	else if (!trusted) score -= 0.1;
	if (trusted) score += 0.2;
	if (ORIGINAL_MARKERS.test(title)) score += 0.1;

	if (song.duration && candidate.duration) {
		const gap = Math.abs(candidate.duration - song.duration) / song.duration;
		if (gap > maxGap) return { ...NOT_IT, relevant: true };
		score += gap <= 0.05 ? 0.25 : gap <= 0.12 ? 0.1 : -0.1;
	} else if (requireDuration) return { ...NOT_IT, relevant: true };

	if (candidate.views && candidate.views > 1) score += Math.min(0.05, Math.log10(candidate.views) / 160);
	const raw = Math.max(0, score);
	return { confidence: Math.min(1, Number(raw.toFixed(2))), raw, relevant: true };
}

/** How likely a search result is to be the wanted kind of track, from 0 (not it) to 1. */
export const scoreCandidate = (candidate: VideoCandidate, song: SongInfo, kind: CandidateKind, options: ScoreOptions = {}): number =>
	assessCandidate(candidate, song, kind, options).confidence;

/** Every believable candidate, most confident first. */
export function rankCandidates(
	candidates: readonly VideoCandidate[],
	song: SongInfo,
	kind: CandidateKind,
	options: ScoreOptions & { minimum?: number } = {},
): Array<{ candidate: VideoCandidate; confidence: number }> {
	const { minimum = MIN_CONFIDENCE, ...scoring } = options;
	return candidates
		.map((candidate) => ({ candidate, ...assessCandidate(candidate, song, kind, scoring) }))
		.filter((entry) => entry.confidence >= minimum)
		.sort((a, b) => b.raw - a.raw)
		.map(({ candidate, confidence }) => ({ candidate, confidence }));
}

/** The best believable candidate, or undefined when none clears the confidence bar. */
export const pickBest = (
	candidates: readonly VideoCandidate[],
	song: SongInfo,
	kind: CandidateKind,
	options: ScoreOptions & { minimum?: number } = {},
) => rankCandidates(candidates, song, kind, options)[0];

export type Version = { candidate: VideoCandidate; confidence: number; excluded?: ExclusionTag };

/**
 * Everything that looks like a karaoke version of the song, for a person to
 * choose from: believable ones first, then the ones the filter ruled out (so a
 * wrong exclusion can be overridden) with the reason.
 */
export function listVersions(candidates: readonly VideoCandidate[], song: SongInfo, limit = 10): Version[] {
	const assessed = candidates
		.map((candidate) => ({ candidate, ...assessCandidate(candidate, song, "karaoke") }))
		.filter((entry) => entry.relevant);
	const believable = assessed.filter((entry) => entry.confidence >= MIN_CONFIDENCE).sort((a, b) => b.raw - a.raw);
	const others = assessed.filter((entry) => entry.confidence < MIN_CONFIDENCE).sort((a, b) => Number(!a.excluded) - Number(!b.excluded) || b.raw - a.raw);
	return [...believable, ...others].slice(0, limit).map(({ candidate, confidence, excluded }) => ({ candidate, confidence, excluded }));
}

export const searchQuery = (song: SongInfo, kind: CandidateKind) =>
	`${song.artist} ${song.title} ${kind === "karaoke" ? "karaoke" : "instrumental"}`.replace(/\s+/g, " ").trim();

type FlatEntry = {
	id?: unknown;
	title?: unknown;
	channel?: unknown;
	uploader?: unknown;
	duration?: unknown;
	view_count?: unknown;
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
			views: typeof entry.view_count === "number" && entry.view_count > 0 ? entry.view_count : undefined,
			// Always rebuilt from the id: a search result's own URL is never trusted.
			url: `https://www.youtube.com/watch?v=${entry.id}`,
		});
	}
	return candidates;
}
