import type { APIRoute } from "astro";
import { openSongAudio } from "../../music/stream-server";
import { byteRange, contentType, mediaHeaders as headers, serveFile } from "../../music/serve-file";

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
