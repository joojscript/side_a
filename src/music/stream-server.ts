import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { promisify } from "node:util";
import { join } from "node:path";

export type StreamResolution = {
  audioUrl: string;
  duration?: number;
  title?: string;
  artist?: string;
};

type YtDlpResult = {
  url?: string;
  duration?: number;
  title?: string;
  artist?: string;
  uploader?: string;
  entries?: Array<YtDlpResult | null>;
};

const execute = promisify(execFile);
const resolutions = new Map<string, Promise<StreamResolution>>();
const executable = process.platform === "win32" ? "yt-dlp.exe" : "yt-dlp";
export const ytDlpPath = process.env.YT_DLP_PATH ?? [
  join(process.cwd(), "node_modules", "youtube-dl-exec", "bin", executable),
  join(process.cwd(), "app", "server", "node_modules", "youtube-dl-exec", "bin", executable),
].find(existsSync) ?? executable;

const safeRemoteUrl = (value: unknown): value is string => {
  if (typeof value !== "string") return false;
  try {
    return ["https:", "http:"].includes(new URL(value).protocol);
  } catch {
    return false;
  }
};

export function resolveSongStream(title: string, artist: string): Promise<StreamResolution> {
  const query = `${artist} ${title} official audio`.trim();
  const key = query.toLocaleLowerCase();
  const cached = resolutions.get(key);
  if (cached) return cached;

  const resolution = execute(
    ytDlpPath,
    ["--dump-single-json", "--format", "bestaudio/best", "--no-playlist", "--no-warnings", "--skip-download", "--", `ytsearch1:${query}`],
    { maxBuffer: 10 * 1024 * 1024, timeout: 30_000 },
  ).then(({ stdout }) => {
    const result = JSON.parse(stdout) as YtDlpResult;
    const media = result.entries?.find((entry): entry is YtDlpResult => Boolean(entry?.url)) ?? result;
    if (!safeRemoteUrl(media.url)) throw new Error("yt-dlp returned no playable audio URL");
    return {
      audioUrl: media.url,
      duration: media.duration,
      title: media.title,
      artist: media.artist ?? media.uploader,
    };
  });

  resolutions.set(key, resolution);
  void resolution.catch(() => resolutions.delete(key));
  return resolution;
}
