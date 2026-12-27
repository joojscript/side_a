import type { APIRoute } from "astro";
import { preloadSongAudio } from "../../music/stream-server";

export const GET: APIRoute = async ({ url }) => {
  const title = url.searchParams.get("title")?.trim();
  const artist = url.searchParams.get("artist")?.trim() ?? "";
  if (!title) {
    return Response.json({ error: "A song title is required" }, {
      status: 400,
      headers: { "Cache-Control": "no-store" },
    });
  }

  try {
    await preloadSongAudio(title, artist);
    return Response.json({ ready: true }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Failed to preload queued song", error);
    return Response.json({ error: "The queued song could not be preloaded" }, {
      status: 502,
      headers: { "Cache-Control": "no-store" },
    });
  }
};
