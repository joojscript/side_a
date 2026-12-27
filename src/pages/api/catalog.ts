import type { APIRoute } from "astro";
import { refreshPersistentCatalog } from "../../music/catalog-service";

export const GET: APIRoute = async ({ url }) => {
	const queries = (url.searchParams.get("queries") ?? "")
		.split("\n")
		.map((query) => query.trim())
		.filter(Boolean);
	const maxSongs = Math.min(
		100,
		Math.max(1, Number(url.searchParams.get("maxSongs") ?? 50) || 50),
	);
	const replaceSources = url.searchParams.get("replaceSources") === "true";
	try {
		const result = await refreshPersistentCatalog({ queries, maxSongs, replaceSources });
		return Response.json(result, {
			headers: { "Cache-Control": "no-store" },
		});
	} catch (error) {
		console.error("Failed to refresh persistent catalog", error);
		return Response.json(
			{ error: "The saved catalog could not be opened or refreshed" },
			{ status: 502, headers: { "Cache-Control": "no-store" } },
		);
	}
};
