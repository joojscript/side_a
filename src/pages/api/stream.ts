import type { APIRoute } from "astro";
import { resolveSongStream } from "../../music/stream-server";

export const GET: APIRoute = async ({ url }) => {
  const title = url.searchParams.get("title")?.trim();
  const artist = url.searchParams.get("artist")?.trim() ?? "";
  if (!title) {
    return Response.json(
      { error: "A song title is required" },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }

  try {
    const stream = await resolveSongStream(title, artist);
    return Response.json(stream, {
      headers: { "Cache-Control": "private, max-age=900" },
    });
  } catch (error) {
    console.error("Failed to resolve song stream", error);
    return Response.json(
      { error: "No playable stream was found" },
      { status: 502, headers: { "Cache-Control": "no-store" } },
    );
  }
};
