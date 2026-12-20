import type { LocalMetadata } from "./domain";
import type { MetadataEnricherPort } from "./ports";

type AudiusTrack = {
  id?: string | number;
  title?: string;
  duration?: number;
  artwork?: { "150x150"?: string; "480x480"?: string; "1000x1000"?: string };
  user?: { name?: string };
  genre?: string;
  release_date?: string;
  is_streamable?: boolean;
  is_stream_gated?: boolean;
  stream?: { url?: string };
};

type AudiusSearchResponse = { data?: AudiusTrack[] };

const isSafeHttpsUrl = (value?: string): value is string => {
  try {
    return Boolean(value && new URL(value).protocol === "https:");
  } catch {
    return false;
  }
};

/** Audius returns a signed stream URL for the complete, streamable track. */
export class AudiusMetadataEnricher implements MetadataEnricherPort {
  constructor(private readonly fetcher: typeof fetch = fetch) {}

  private async search(term: string, limit: number): Promise<LocalMetadata[]> {
    const url = `https://api.audius.co/v1/tracks/search?${new URLSearchParams({ query: term, limit: String(limit) })}`;
    try {
      const response = await this.fetcher(url, {
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) return [];
      const data = (await response.json()) as AudiusSearchResponse;
      return (data.data ?? []).flatMap((track) => {
        // Never expose a gated, unstreamable, missing, or non-HTTPS result.
        // Audius' signed stream URL represents the complete track, unlike a previewUrl.
        if (
          !track.title ||
          !track.is_streamable ||
          track.is_stream_gated ||
          !isSafeHttpsUrl(track.stream?.url) ||
          !track.duration ||
          track.duration <= 0
        )
          return [];
        return [
          {
            title: track.title,
            artist: track.user?.name,
            genre: track.genre,
            artworkUrl:
              track.artwork?.["1000x1000"] ??
              track.artwork?.["480x480"] ??
              track.artwork?.["150x150"],
            audioUrl: track.stream.url,
            duration: track.duration,
            year: track.release_date ? Number(track.release_date.slice(0, 4)) : undefined,
          },
        ];
      });
    } catch {
      return [];
    }
  }

  async searchSongs(term: string, limit = 10): Promise<LocalMetadata[]> {
    return this.search(term, limit);
  }

  async enrich(metadata: LocalMetadata): Promise<LocalMetadata | undefined> {
    if (!metadata.title) return undefined;
    return (await this.search([metadata.artist, metadata.title].filter(Boolean).join(" "), 1))[0];
  }
}
