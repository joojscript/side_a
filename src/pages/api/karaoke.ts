import type { APIRoute } from "astro";
import { karaoke } from "../../music/karaoke-server";

/** The song's karaoke track: poll until `ready` or `unavailable`. Preparation continues in the background. */
export const GET: APIRoute = ({ url }) => {
	const title = url.searchParams.get("title")?.trim();
	if (!title) {
		return Response.json({ error: "A song title is required" }, { status: 400, headers: { "Cache-Control": "no-store" } });
	}
	const state = karaoke().stateFor({
		title,
		artist: url.searchParams.get("artist")?.trim() ?? "",
		album: url.searchParams.get("album")?.trim() || undefined,
		duration: Number(url.searchParams.get("duration")) || undefined,
	});
	return Response.json(state, { headers: { "Cache-Control": "no-store" } });
};
