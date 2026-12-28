import type { APIRoute } from "astro";
import { karaoke } from "../../music/karaoke-server";
import { serveFile } from "../../music/serve-file";

/** Serves a prepared karaoke video or instrumental, with range support so the player can seek. */
export const GET: APIRoute = async ({ url, request }) => {
	const path = await karaoke().mediaFile(url.searchParams.get("id") ?? "", url.searchParams.get("part") ?? "");
	if (!path) return new Response("No such karaoke track", { status: 404 });
	return serveFile(path, request.headers.get("range"));
};
