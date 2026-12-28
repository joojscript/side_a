import type { APIRoute } from "astro";
import { karaoke } from "../../music/karaoke-server";

const VIDEO_ID = /^[\w-]{6,20}$/;

/** Remembers which karaoke version to use for a song (`id: null` goes back to automatic). */
export const POST: APIRoute = async ({ request }) => {
	// A page on another site cannot send JSON without the browser asking this server first.
	if (!request.headers.get("content-type")?.includes("application/json")) {
		return Response.json({ error: "Expected JSON" }, { status: 415 });
	}
	const body = await request.json().catch(() => undefined) as { title?: unknown; artist?: unknown; duration?: unknown; id?: unknown } | undefined;
	const title = typeof body?.title === "string" ? body.title.trim() : "";
	const id = body?.id === null ? undefined : body?.id;
	if (!title || (id !== undefined && (typeof id !== "string" || !VIDEO_ID.test(id)))) {
		return Response.json({ error: "A song title and a valid version id are required" }, { status: 400 });
	}
	try {
		const accepted = await karaoke().choose(
			{ title, artist: typeof body?.artist === "string" ? body.artist.trim() : "", duration: typeof body?.duration === "number" ? body.duration : undefined },
			id as string | undefined,
		);
		return accepted ? Response.json({ ok: true }) : Response.json({ error: "That version was not found for this song" }, { status: 404 });
	} catch (error) {
		console.error("Failed to choose a karaoke version", error);
		return Response.json({ error: "The choice could not be saved" }, { status: 502 });
	}
};
