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
  ext?: string;
  format_id?: string;
  webpage_url?: string;
  http_headers?: Record<string, unknown>;
  entries?: Array<YtDlpResult | null>;
};

const execute = promisify(execFile);
/** What yt-dlp resolved for a song, including what is needed to fetch exactly that format again. */
type ResolvedMedia = StreamResolution & { ext?: string; formatId?: string; pageUrl?: string; headers: Record<string, string>; resolvedAt: number };

const resolutions = new Map<string, Promise<ResolvedMedia>>();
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

/**
 * Runs at most `max` tasks at once, oldest first. A song somebody is waiting
 * to hear can be moved to the front of the line.
 */
export function createLimiter(max: number) {
  let running = 0;
  const waiting: Array<{ key: string; start: () => void }> = [];
  return {
    run<T>(key: string, task: () => Promise<T>): Promise<T> {
      return new Promise<T>((resolve, reject) => {
        const start = () => {
          running += 1;
          task().then(resolve, reject).finally(() => {
            running -= 1;
            waiting.shift()?.start();
          });
        };
        if (running < max) start();
        else waiting.push({ key, start });
      });
    },
    prioritize(key: string) {
      const index = waiting.findIndex(entry => entry.key === key);
      if (index > 0) waiting.unshift(...waiting.splice(index, 1));
    },
  };
}

const positive = (value: string | undefined, fallback: number) => Math.max(1, Math.floor(Number(value)) || fallback);
const lookups = createLimiter(positive(process.env.SIDE_A_MAX_LOOKUPS, 3));
const transfers = createLimiter(positive(process.env.SIDE_A_MAX_DOWNLOADS, 2));

function resolveMedia(title: string, artist: string): Promise<ResolvedMedia> {
  const query = songQuery(title, artist);
  const key = songKey(title, artist);
  const cached = resolutions.get(key);
  if (cached) return cached;

  const resolution = lookups.run(key, () => execute(
    ytDlpPath,
    ["--dump-single-json", "--format", "bestaudio/best", "--no-playlist", "--no-warnings", "--skip-download", "--", `ytsearch1:${query}`],
    { maxBuffer: 10 * 1024 * 1024, timeout: 30_000 },
  )).then(({ stdout }) => {
    const result = JSON.parse(stdout) as YtDlpResult;
    const media = result.entries?.find((entry): entry is YtDlpResult => Boolean(entry?.url)) ?? result;
    if (!safeRemoteUrl(media.url)) throw new Error("yt-dlp returned no playable audio URL");
    const headers: Record<string, string> = {};
    for (const [name, value] of Object.entries(media.http_headers ?? {})) {
      if (typeof value === "string" && !/^(range|accept-encoding|host|content-length)$/i.test(name)) headers[name] = value;
    }
    return {
      audioUrl: media.url,
      duration: media.duration,
      title: media.title,
      artist: media.artist ?? media.uploader,
      ext: media.ext,
      formatId: media.format_id,
      pageUrl: safeRemoteUrl(media.webpage_url) ? media.webpage_url : undefined,
      headers,
      resolvedAt: Date.now(),
    };
  });

  resolutions.set(key, resolution);
  void resolution.catch(() => resolutions.delete(key));
  return resolution;
}

export function resolveSongStream(title: string, artist: string): Promise<StreamResolution> {
  return resolveMedia(title, artist).then(({ audioUrl, duration, title, artist }) => ({ audioUrl, duration, title, artist }));
}

/** Roughly the first one to two minutes of a song, enough to start playing while the rest downloads. */
export const HEAD_BYTES = 1_500_000;
const URL_WARMUP_MS = Number(process.env.SIDE_A_URL_WARMUP_MS ?? 6_500);
const pause = (ms: number) => ms > 0 ? new Promise<void>(resolve => setTimeout(resolve, ms)) : Promise.resolve();
export type AudioHead = { bytes: Buffer; total: number; ext: string };
const heads = new Map<string, Promise<AudioHead>>();

/**
 * Fetches the first bytes of the exact audio file the full download will
 * produce, so playback can begin long before that download finishes.
 */
export function preloadSongHead(title: string, artist: string): Promise<AudioHead> {
  const key = songKey(title, artist);
  const cached = heads.get(key);
  if (cached) return cached;

  const head = (async () => {
    const media = await resolveMedia(title, artist);
    if (!media.ext || !media.formatId) throw new Error("The audio format is unknown, so it cannot be matched to the full download");
    // YouTube rejects a media URL for the first few seconds after it is issued
    // (yt-dlp itself sleeps 6s), so wait that out and retry the odd early 403.
    await pause(Math.max(0, media.resolvedAt + URL_WARMUP_MS - Date.now()));
    let response: Response;
    for (let attempt = 1; ; attempt += 1) {
      response = await fetch(media.audioUrl, {
        headers: { ...media.headers, Range: `bytes=0-${HEAD_BYTES - 1}` },
        signal: AbortSignal.timeout(30_000),
      });
      if (response.status !== 403 || attempt >= 4) break;
      await response.body?.cancel();
      await pause(1_500);
    }
    if (response.status !== 206 || !response.body) {
      await response.body?.cancel();
      throw new Error(`The audio source does not support partial requests (${response.status})`);
    }
    const total = Number(response.headers.get("content-range")?.match(/\/(\d+)$/)?.[1]);
    if (!Number.isSafeInteger(total) || total <= 0) throw new Error("The audio source did not report its size");
    return { bytes: Buffer.from(await response.arrayBuffer()), total, ext: media.ext };
  })();

  heads.set(key, head);
  void head.catch(() => heads.delete(key));
  return head;
}

/** Downloads a complete playable file for a queued song and reuses it thereafter. */
export function preloadSongAudio(title: string, artist: string): Promise<string> {
  const query = songQuery(title, artist);
  const key = songKey(title, artist);
  const cached = downloads.get(key);
  if (cached) return cached;

  const download = transfers.run(key, async () => {
    await mkdir(cacheDirectory, { recursive: true });
    const prefix = cachePrefix(key);
    const existing = (await readdir(cacheDirectory)).find(file => file.startsWith(`${prefix}.`) && !/\.(part|ytdl)$/.test(file));
    if (existing) return join(cacheDirectory, existing);

    // Download the very format the head came from, so the two always splice together.
    const media = await resolveMedia(title, artist).catch(() => undefined);
    const target = media?.pageUrl && media.formatId
      ? ["--format", media.formatId, "--", media.pageUrl]
      : ["--format", "bestaudio/best", "--", `ytsearch1:${query}`];
    const output = join(cacheDirectory, `${prefix}.%(ext)s`);
    await execute(ytDlpPath, [
      "--no-playlist",
      "--no-warnings",
      "--output", output,
      ...target,
    ], { maxBuffer: 10 * 1024 * 1024, timeout: 120_000 });
    const downloaded = (await readdir(cacheDirectory)).find(file => file.startsWith(`${prefix}.`) && !/\.(part|ytdl)$/.test(file));
    if (!downloaded) throw new Error("yt-dlp produced no audio file");
    const path = join(cacheDirectory, downloaded);
    if (!(await stat(path)).size) throw new Error("yt-dlp produced an empty audio file");
    return path;
  });

  downloads.set(key, download);
  void download.then(() => heads.delete(key), () => downloads.delete(key));
  return download;
}

export type SongAudio = { path: string } | { head: AudioHead; complete: Promise<string> };

/**
 * Resolves as soon as the song can start playing: with the whole file if it is
 * already downloaded, otherwise with its first seconds and a promise for the
 * rest. `urgent` moves the song to the front of the download line.
 */
export function openSongAudio(title: string, artist: string, urgent = true): Promise<SongAudio> {
  const key = songKey(title, artist);
  const complete = preloadSongAudio(title, artist);
  const head = preloadSongHead(title, artist);
  if (urgent) {
    lookups.prioritize(key);
    transfers.prioritize(key);
  }
  return Promise.race<SongAudio>([
    complete.then(path => ({ path })),
    // Without a head the song simply waits for the full file.
    head.then(value => ({ head: value, complete }), () => complete.then(path => ({ path }))),
  ]);
}
