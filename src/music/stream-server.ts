import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readdir, stat } from "node:fs/promises";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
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
const downloads = new Map<string, Promise<string>>();
const cacheDirectory = process.env.SIDE_A_AUDIO_CACHE ?? join(tmpdir(), "side-a-audio-cache");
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

const songQuery = (title: string, artist: string) => `${artist} ${title} official audio`.trim();
const songKey = (title: string, artist: string) => songQuery(title, artist).toLocaleLowerCase();
const cachePrefix = (key: string) => createHash("sha256").update(key).digest("hex");

export function resolveSongStream(title: string, artist: string): Promise<StreamResolution> {
  const query = songQuery(title, artist);
  const key = songKey(title, artist);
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

/** Downloads a complete playable file for a queued song and reuses it thereafter. */
export function preloadSongAudio(title: string, artist: string): Promise<string> {
  const query = songQuery(title, artist);
  const key = songKey(title, artist);
  const cached = downloads.get(key);
  if (cached) return cached;

  const download = (async () => {
    await mkdir(cacheDirectory, { recursive: true });
    const prefix = cachePrefix(key);
    const existing = (await readdir(cacheDirectory)).find(file => file.startsWith(`${prefix}.`));
    if (existing) return join(cacheDirectory, existing);

    const output = join(cacheDirectory, `${prefix}.%(ext)s`);
    await execute(ytDlpPath, [
      "--format", "bestaudio/best",
      "--no-playlist",
      "--no-warnings",
      "--output", output,
      "--", `ytsearch1:${query}`,
    ], { maxBuffer: 10 * 1024 * 1024, timeout: 120_000 });
    const downloaded = (await readdir(cacheDirectory)).find(file => file.startsWith(`${prefix}.`));
    if (!downloaded) throw new Error("yt-dlp produced no audio file");
    const path = join(cacheDirectory, downloaded);
    if (!(await stat(path)).size) throw new Error("yt-dlp produced an empty audio file");
    return path;
  })();

  downloads.set(key, download);
  void download.catch(() => downloads.delete(key));
  return download;
}
