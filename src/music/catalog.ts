import type { LocalMetadata, Song } from "./domain";

export type CatalogConfig = {
	queries: readonly string[];
	replaceSources?: boolean;
	cacheMinutes: number;
	maxSongs: number;
};

export type CatalogResult = {
	songs: Song[];
	fetched: number;
	inserted: number;
	updated: number;
	error?: string;
};

export async function loadCatalog(
	config: CatalogConfig,
	_enricher?: unknown,
	_force = false,
	onSong?: (song: Song, source: string) => void,
): Promise<CatalogResult> {
	const params = new URLSearchParams({
		queries: config.queries.join("\n"),
		replaceSources: String(Boolean(config.replaceSources)),
		maxSongs: String(config.maxSongs),
	});
	const response = await fetch(`/api/catalog?${params}`, { cache: "no-store" });
	if (!response.ok) throw new Error(`Catalog request failed (${response.status})`);
	const result = (await response.json()) as CatalogResult;
	result.songs.forEach((song) => onSong?.(song, "saved catalog"));
	return result;
}

export type { LocalMetadata };
