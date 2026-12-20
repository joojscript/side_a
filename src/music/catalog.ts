import { QueryClient } from "@tanstack/react-query";
import type { LocalMetadata, Song } from "./domain";

export const catalogQueryClient = new QueryClient({
	defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } },
});

export type CatalogConfig = {
	queries: readonly string[];
	replaceSources?: boolean;
	cacheMinutes: number;
	maxSongs: number;
};

export async function loadCatalog(
	config: CatalogConfig,
	_enricher?: unknown,
	force = false,
	onSong?: (song: Song, source: string) => void,
): Promise<Song[]> {
	const queries = config.replaceSources ? config.queries : config.queries;
	const key = ["catalog-server-v1", queries, config.maxSongs];
	const cached = catalogQueryClient.getQueryData<Song[]>(key);
	if (!force && cached?.length) {
		cached.forEach((song) => onSong?.(song, "cache"));
		return cached;
	}
	return catalogQueryClient.fetchQuery({
		queryKey: key,
		staleTime: config.cacheMinutes * 60_000,
		gcTime: config.cacheMinutes * 60_000,
		queryFn: async () => {
			const params = new URLSearchParams({
				queries: queries.join("\n"),
				maxSongs: String(config.maxSongs),
			});
			const response = await fetch(`/api/catalog?${params}`, {
				cache: force ? "no-store" : "default",
			});
			if (!response.ok) throw new Error(`Catalog request failed (${response.status})`);
			const songs = (await response.json()) as Song[];
			songs.forEach((song) => onSong?.(song, "server catalog"));
			return songs;
		},
	});
}

export type { LocalMetadata };
