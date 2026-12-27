import type { APIRoute } from "astro";
import { findLyrics } from "../../music/lyrics-server";

export const GET: APIRoute = async ({ url }) => {
	const title = url.searchParams.get("title")?.trim();
	if (!title) {
		return Response.json({ error: "A song title is required" }, { status: 400, headers: { "Cache-Control": "no-store" } });
	}
	const duration = Number(url.searchParams.get("duration")) || undefined;
	try {
		const lyrics = await findLyrics({
			title,
			artist: url.searchParams.get("artist")?.trim() ?? "",
			album: url.searchParams.get("album")?.trim() || undefined,
			duration,
		});
		if (!lyrics) return Response.json({ error: "No lyrics found" }, { status: 404, headers: { "Cache-Control": "no-store" } });
		return Response.json(lyrics, { headers: { "Cache-Control": "private, max-age=3600" } });
	} catch (error) {
		console.error("Failed to look up lyrics", error);
		return Response.json({ error: "Lyrics are unavailable right now" }, { status: 502, headers: { "Cache-Control": "no-store" } });
	}
};
