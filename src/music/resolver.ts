import type { Song } from "./domain";

export type ResolvedAudio = {
  audioUrl: string;
  duration?: number;
  title?: string;
  artist?: string;
  album?: string;
  artworkUrl?: string;
};

const defaultHelperUrl = "http://127.0.0.1:8787";
const helperUrl = (import.meta.env.VITE_SIDE_A_AUDIO_HELPER_URL as string | undefined)?.replace(/\/$/, "") ?? defaultHelperUrl;

const isSafeMediaUrl = (value: unknown): value is string => {
  try {
    const url = new URL(String(value));
    return url.protocol === "http:" || url.protocol === "https:" || url.protocol === "blob:";
  } catch {
    return false;
  }
};

/**
 * Resolves a URL explicitly supplied by the user through the local helper.
 * The helper is responsible for invoking yt-dlp only for authorized sources.
 */
export async function resolveAuthorizedSource(song: Song, sourceUrl: string, fetcher: typeof fetch = fetch): Promise<ResolvedAudio> {
  const response = await fetcher(`${helperUrl}/resolve`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({
      sourceUrl,
      metadata: { title: song.title, artist: song.artist, album: song.album, duration: song.duration },
      authorizationConfirmed: true,
    }),
    signal: AbortSignal.timeout(120_000),
  });
  if (!response.ok) throw new Error(response.status === 403 ? "The audio helper rejected this source." : "The audio helper could not resolve this source.");
  const result = (await response.json()) as Partial<ResolvedAudio>;
  if (!isSafeMediaUrl(result.audioUrl)) throw new Error("The audio helper returned an invalid audio URL.");
  return result as ResolvedAudio;
}
