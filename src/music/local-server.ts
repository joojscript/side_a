import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { readdir, realpath, stat } from "node:fs/promises";
import { basename, extname, relative, resolve, sep } from "node:path";
import { Readable } from "node:stream";
import { AUDIO_EXTENSIONS, artistFromFileName, titleFromFileName, type Song } from "./domain";

const localFiles = new Map<string, string>();

/** Ids of the files found by the latest scan. */
export const knownLocalIds = (): ReadonlySet<string> => new Set(localFiles.keys());

const stableId = (path: string) => createHash("sha256").update(path).digest("hex").slice(0, 24);
const artworkIndex = (id: string) => Number.parseInt(id.slice(0, 4), 16) % 8;

export async function scanLocalSongs(directory: string | undefined): Promise<Song[]> {
  if (!directory?.trim()) {
    localFiles.clear();
    return [];
  }
  const root = await realpath(resolve(directory));
  localFiles.clear();
  const files: string[] = [];
  const visit = async (current: string) => {
    const entries = await readdir(current, { withFileTypes: true });
    await Promise.all(entries.map(async entry => {
      const path = resolve(current, entry.name);
      if (entry.isDirectory()) await visit(path);
      else if (entry.isFile() && AUDIO_EXTENSIONS.has(extname(entry.name).slice(1).toLowerCase())) files.push(path);
    }));
  };
  await visit(root);
  files.sort((left, right) => left.localeCompare(right));
  return Promise.all(files.map(async path => {
    const info = await stat(path);
    const relativePath = relative(root, path);
    if (relativePath.startsWith(`..${sep}`) || relativePath === "..") throw new Error("Song escaped configured directory");
    const id = `local:${stableId(path)}`;
    localFiles.set(id, path);
    const name = basename(path);
    return {
      id,
      title: titleFromFileName(name),
      artist: artistFromFileName(name) ?? "Local file",
      duration: 0,
      audioUrl: `/api/local-audio?id=${encodeURIComponent(id)}`,
      source: "local" as const,
      fileName: relativePath,
      fileSize: info.size,
      karaoke: false,
      art: artworkIndex(id),
      metadataStatus: "local" as const,
    };
  }));
}

export async function localAudioResponse(id: string, request: Request): Promise<Response> {
  const path = localFiles.get(id);
  if (!path) return new Response("Local song not found", { status: 404 });
  const info = await stat(path);
  const size = info.size;
  const range = request.headers.get("range")?.match(/^bytes=(\d*)-(\d*)$/);
  const extension = extname(path).slice(1).toLowerCase();
  const type = ({ mp3: "audio/mpeg", m4a: "audio/mp4", mp4: "audio/mp4", aac: "audio/aac", wav: "audio/wav", flac: "audio/flac", ogg: "audio/ogg", oga: "audio/ogg", opus: "audio/ogg", webm: "audio/webm" } as Record<string, string>)[extension] ?? "application/octet-stream";
  if (range) {
    const start = range[1] ? Number(range[1]) : 0;
    const end = range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start || start >= size) {
      return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
    }
    return new Response(Readable.toWeb(createReadStream(path, { start, end })) as ReadableStream, {
      status: 206,
      headers: { "Accept-Ranges": "bytes", "Cache-Control": "private, max-age=3600", "Content-Length": String(end - start + 1), "Content-Range": `bytes ${start}-${end}/${size}`, "Content-Type": type },
    });
  }
  return new Response(Readable.toWeb(createReadStream(path)) as ReadableStream, {
    headers: { "Accept-Ranges": "bytes", "Cache-Control": "private, max-age=3600", "Content-Length": String(size), "Content-Type": type },
  });
}
