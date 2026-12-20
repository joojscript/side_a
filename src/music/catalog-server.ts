import { ItunesMetadataEnricher } from "./adapters";
import type { LocalMetadata, Song } from "./domain";
import { MusicBrainzEnricher } from "./remote";

export type ServerCatalogConfig = {
	queries: readonly string[];
	replaceSources?: boolean;
	maxSongs: number;
};

export const defaultCatalogQueries = [
	"The Beatles",
	"Elvis Presley",
	"Miles Davis",
	"Aretha Franklin",
	"Bob Dylan",
	"classic rock",
	"jazz standards",
	"rock and roll classics",
	"blues hits",
	"soul classics",
	"pop classics",
] as const;

const effectiveQueries = (config: ServerCatalogConfig) =>
	config.replaceSources
		? config.queries
		: [...defaultCatalogQueries, ...config.queries];

const toSong = (metadata: LocalMetadata, index: number, source: string): Song => ({
	id: `remote:${source}:${metadata.title}:${metadata.artist ?? ""}`,
	title: metadata.title!,
	artist: metadata.artist ?? "Unknown artist",
	album: metadata.album,
	year: metadata.year,
	genre: metadata.genre,
	duration: metadata.duration ?? 0,
	artworkUrl: metadata.artworkUrl,
	audioUrl: metadata.audioUrl,
	source: "remote",
	karaoke: Boolean(metadata.audioUrl),
	art: index % 8,
	metadataStatus: metadata.audioUrl ? "enriched" : "unavailable",
});

export async function fetchCatalogFromProviders(
	config: ServerCatalogConfig,
): Promise<Song[]> {
	const queries = [
		...new Set(
			effectiveQueries(config)
				.map((query) => query.trim())
				.filter(Boolean),
		),
	];
	const itunes = new ItunesMetadataEnricher();
	const musicBrainz = new MusicBrainzEnricher();
	const sources = [
		{ name: "iTunes", search: (query: string, limit: number) => itunes.searchSongs(query, limit) },
		{ name: "MusicBrainz", search: (query: string, limit: number) => musicBrainz.searchSongs(query, limit) },
		{
			name: "iTunes artist catalog",
			search: (query: string, limit: number) => itunes.searchSongs(`${query} greatest hits`, limit),
		},
	];
	const limit = Math.max(1, Math.ceil(config.maxSongs / Math.max(1, queries.length)));
	const found: Song[] = [];
	const seen = new Set<string>();
	const publish = (metadata: LocalMetadata, source: string) => {
		if (!metadata.title || found.length >= config.maxSongs) return;
		const identity = `${metadata.title}:${metadata.artist ?? ""}`;
		if (seen.has(identity)) return;
		seen.add(identity);
		found.push(toSong(metadata, found.length, source));
	};

	await Promise.all(
		sources.flatMap((source) =>
			queries.map((query) =>
				source.search(query, limit).then((results) => {
					results.forEach((result) => publish(result, source.name));
				}),
			),
		),
	);
	if (!found.length) throw new Error("Catalog sources returned no songs");
	return found;
}
