import type { APIRoute } from "astro";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { Readable } from "node:stream";
import { preloadSongAudio } from "../../music/stream-server";

const contentType = (path: string) => {
  const extension = path.split(".").pop()?.toLowerCase();
  return ({
    m4a: "audio/mp4",
    mp4: "audio/mp4",
    mp3: "audio/mpeg",
    opus: "audio/ogg",
    ogg: "audio/ogg",
    webm: "audio/webm",
  } as Record<string, string>)[extension ?? ""] ?? "application/octet-stream";
};

export const GET: APIRoute = async ({ url, request }) => {
  const title = url.searchParams.get("title")?.trim();
  const artist = url.searchParams.get("artist")?.trim() ?? "";
  if (!title) return new Response("A song title is required", { status: 400 });

  try {
    const path = await preloadSongAudio(title, artist);
    const size = (await stat(path)).size;
    const range = request.headers.get("range")?.match(/^bytes=(\d*)-(\d*)$/);
    if (range) {
      const start = range[1] ? Number(range[1]) : 0;
      const end = range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start || start >= size) {
        return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
      }
      return new Response(Readable.toWeb(createReadStream(path, { start, end })) as ReadableStream, {
        status: 206,
        headers: {
          "Accept-Ranges": "bytes",
          "Cache-Control": "private, max-age=86400",
          "Content-Length": String(end - start + 1),
          "Content-Range": `bytes ${start}-${end}/${size}`,
          "Content-Type": contentType(path),
        },
      });
    }
    return new Response(Readable.toWeb(createReadStream(path)) as ReadableStream, {
      headers: {
        "Accept-Ranges": "bytes",
        "Cache-Control": "private, max-age=86400",
        "Content-Length": String(size),
        "Content-Type": contentType(path),
      },
    });
  } catch (error) {
    console.error("Failed to serve cached audio", error);
    return new Response("No playable audio was found", { status: 502 });
  }
};
