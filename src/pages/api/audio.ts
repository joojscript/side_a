import type { APIRoute } from "astro";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { Readable } from "node:stream";
import { openSongAudio } from "../../music/stream-server";

const contentType = (name: string) => {
  const extension = name.split(".").pop()?.toLowerCase();
  return ({
    m4a: "audio/mp4",
    mp4: "audio/mp4",
    mp3: "audio/mpeg",
    opus: "audio/ogg",
    ogg: "audio/ogg",
    webm: "audio/webm",
  } as Record<string, string>)[extension ?? ""] ?? "application/octet-stream";
};

const headers = (type: string, length: number) => ({
  "Accept-Ranges": "bytes",
  "Cache-Control": "private, max-age=86400",
  "Content-Length": String(length),
  "Content-Type": type,
});

/** The requested byte span of a `size`-byte resource, or "invalid" when it cannot be satisfied. */
function byteRange(header: string | null, size: number): { start: number; end: number } | "invalid" | undefined {
  const match = header?.match(/^bytes=(\d*)-(\d*)$/);
  if (!match) return undefined;
  const start = match[1] ? Number(match[1]) : 0;
  const end = match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start || start >= size) return "invalid";
  return { start, end };
}

async function serveFile(path: string, rangeHeader: string | null) {
  const size = (await stat(path)).size;
  const type = contentType(path);
  const range = byteRange(rangeHeader, size);
  if (range === "invalid") return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
  if (range) {
    return new Response(Readable.toWeb(createReadStream(path, range)) as ReadableStream, {
      status: 206,
      headers: { ...headers(type, range.end - range.start + 1), "Content-Range": `bytes ${range.start}-${range.end}/${size}` },
    });
  }
  return new Response(Readable.toWeb(createReadStream(path)) as ReadableStream, { headers: headers(type, size) });
}

export const GET: APIRoute = async ({ url, request }) => {
  const title = url.searchParams.get("title")?.trim();
  const artist = url.searchParams.get("artist")?.trim() ?? "";
  if (!title) return new Response("A song title is required", { status: 400 });

  try {
    const rangeHeader = request.headers.get("range");
    const source = await openSongAudio(title, artist);
    if ("head" in source) {
      // The file is still downloading. Whatever the first seconds cover is
      // answered straight away; anything further waits for the full file.
      const { bytes, total, ext } = source.head;
      const range = byteRange(rangeHeader, total);
      if (range && range !== "invalid" && range.start < bytes.length) {
        const end = Math.min(range.end, bytes.length - 1);
        return new Response(new Uint8Array(bytes.subarray(range.start, end + 1)), {
          status: 206,
          headers: { ...headers(contentType(`audio.${ext}`), end - range.start + 1), "Content-Range": `bytes ${range.start}-${end}/${total}` },
        });
      }
      return await serveFile(await source.complete, rangeHeader);
    }
    return await serveFile(source.path, rangeHeader);
  } catch (error) {
    console.error("Failed to serve cached audio", error);
    return new Response("No playable audio was found", { status: 502 });
  }
};
