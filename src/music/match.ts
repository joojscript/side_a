import type { LocalMetadata } from "./domain";

// Local files get their cover, genre, album and year from the same catalog
// providers as online songs. A provider returns its best guesses, so every
// candidate is verified here before any of its data is trusted.

const PLACEHOLDER_ARTISTS = new Set(["local file", "unknown artist"]);

/** True for a missing artist or one of the fallbacks used when none is known. */
export const isUnknownArtist = (artist?: string) =>
	!artist?.trim() || PLACEHOLDER_ARTISTS.has(artist.trim().toLowerCase());

/** The artist worth searching for, or undefined when it is only a placeholder. */
export const knownArtist = (artist?: string) =>
	isUnknownArtist(artist) ? undefined : artist?.trim();

// " - Remastered 2011", " - Live", " - Single Version" and similar trailers.
const VERSION_SUFFIX =
	/\s[-–—]\s(?:\d{4}\s)?(?:remaster(?:ed)?|live|mono|stereo|single|radio edit|album version|bonus track|deluxe|from\b).*$/;

export function normalizeForMatch(value: string): string {
	return value
		.normalize("NFKD")
		.replace(/\p{M}/gu, "")
		.toLowerCase()
		.replace(VERSION_SUFFIX, " ")
		.replace(/[([][^)\]]*[)\]]/g, " ")
		.replace(/\b(?:feat|ft|featuring)\b\.?.*$/, " ")
		.replace(/&/g, " and ")
		.replace(/[^\p{L}\p{N}]+/gu, " ")
		.trim();
}

const tokens = (value: string) => value.split(" ").filter(Boolean);

export function titlesMatch(left: string, right: string): boolean {
	const a = normalizeForMatch(left);
	return a !== "" && a === normalizeForMatch(right);
}

export function artistsMatch(left: string, right: string): boolean {
	const strip = (value: string) => normalizeForMatch(value).replace(/^the /, "");
	const a = strip(left);
	const b = strip(right);
	if (!a || !b) return false;
	if (a === b) return true;
	// "Miles Davis" also matches "Miles Davis Quintet", but a single word such
	// as "Prince" must not match "Prince Royce".
	const [short, long] = a.length <= b.length ? [tokens(a), tokens(b)] : [tokens(b), tokens(a)];
	return short.length >= 2 && short.every((token) => long.includes(token));
}

/**
 * Picks the first provider result that is really the requested song. With a
 * known artist both title and artist must agree; without one the title must
 * match exactly, so a vague filename never borrows an unrelated cover.
 */
export function pickBestMatch(
	query: { title: string; artist?: string },
	candidates: readonly LocalMetadata[],
): LocalMetadata | undefined {
	const artist = knownArtist(query.artist);
	return candidates.find(
		(candidate) =>
			Boolean(candidate.title) &&
			titlesMatch(query.title, candidate.title!) &&
			(!artist || (Boolean(candidate.artist) && artistsMatch(artist, candidate.artist!))),
	);
}
