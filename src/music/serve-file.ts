import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { Readable } from "node:stream";

export const contentType = (name: string) => {
  const extension = name.split(".").pop()?.toLowerCase();
  return ({
    m4a: "audio/mp4",
    mp4: "video/mp4",
    mp3: "audio/mpeg",
    opus: "audio/ogg",
    ogg: "audio/ogg",
    webm: "audio/webm",
    wav: "audio/wav",
    flac: "audio/flac",
    mkv: "video/x-matroska",
  } as Record<string, string>)[extension ?? ""] ?? "application/octet-stream";
};

export const mediaHeaders = (type: string, length: number) => ({
  "Accept-Ranges": "bytes",
  "Cache-Control": "private, max-age=86400",
  "Content-Length": String(length),
  "Content-Type": type,
});

/** The requested byte span of a `size`-byte resource, or "invalid" when it cannot be satisfied. */
export function byteRange(header: string | null, size: number): { start: number; end: number } | "invalid" | undefined {
  const match = header?.match(/^bytes=(\d*)-(\d*)$/);
  if (!match) return undefined;
  const start = match[1] ? Number(match[1]) : 0;
  const end = match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start || start >= size) return "invalid";
  return { start, end };
}

/** Streams a file, honouring a `Range` header so media elements can seek. */
export async function serveFile(path: string, rangeHeader: string | null) {
  const size = (await stat(path)).size;
  const type = contentType(path);
  const range = byteRange(rangeHeader, size);
  if (range === "invalid") return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
  if (range) {
    return new Response(Readable.toWeb(createReadStream(path, range)) as ReadableStream, {
      status: 206,
      headers: { ...mediaHeaders(type, range.end - range.start + 1), "Content-Range": `bytes ${range.start}-${range.end}/${size}` },
    });
  }
  return new Response(Readable.toWeb(createReadStream(path)) as ReadableStream, { headers: mediaHeaders(type, size) });
}
