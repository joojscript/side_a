import type { APIRoute } from "astro";
import { spawn } from "node:child_process";
import { Readable } from "node:stream";
import { ytDlpPath } from "../../music/stream-server";

export const GET: APIRoute = async ({ url, request }) => {
  const title = url.searchParams.get("title")?.trim();
  const artist = url.searchParams.get("artist")?.trim() ?? "";
  if (!title) return new Response("A song title is required", { status: 400 });

  const query = `${artist} ${title} official audio`.trim();
  const process = spawn(ytDlpPath, [
    "--format", "bestaudio/best",
    "--no-playlist",
    "--no-warnings",
    "--output", "-",
    "--", `ytsearch1:${query}`,
  ], { stdio: ["ignore", "pipe", "pipe"] });

  request.signal.addEventListener("abort", () => process.kill(), { once: true });
  process.stderr.on("data", (chunk) => console.error("yt-dlp audio stream:", String(chunk).trim()));
  process.on("error", (error) => console.error("Failed to start yt-dlp audio stream", error));

  return new Response(Readable.toWeb(process.stdout) as ReadableStream, {
    headers: {
      "Cache-Control": "no-store",
      "Content-Type": "audio/webm",
    },
  });
};
