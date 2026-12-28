import type { APIRoute } from "astro";
import { karaoke } from "../../music/karaoke-server";

/** The karaoke versions found for a song, so a person can pick another than the automatic one. */
export const GET: APIRoute = async ({ url }) => {
	const title = url.searchParams.get("title")?.trim();
	if (!title) {
		return Response.json({ error: "A song title is required" }, { status: 400, headers: { "Cache-Control": "no-store" } });
	}
	try {
		const result = await karaoke().versions({
			title,
			artist: url.searchParams.get("artist")?.trim() ?? "",
			duration: Number(url.searchParams.get("duration")) || undefined,
		});
		return Response.json(result, { headers: { "Cache-Control": "no-store" } });
	} catch (error) {
		console.error("Failed to list karaoke versions", error);
		return Response.json({ error: "Karaoke versions are unavailable right now" }, { status: 502, headers: { "Cache-Control": "no-store" } });
	}
};
