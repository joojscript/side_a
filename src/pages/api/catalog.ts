import type { APIRoute } from "astro";
import { fetchCatalogFromProviders } from "../../music/catalog-server";

export const GET: APIRoute = async ({ url }) => {
	const queries = (url.searchParams.get("queries") ?? "")
		.split("\n")
		.map((query) => query.trim())
		.filter(Boolean);
	const maxSongs = Math.min(
		100,
		Math.max(1, Number(url.searchParams.get("maxSongs") ?? 50) || 50),
	);
	try {
		const songs = await fetchCatalogFromProviders({ queries, maxSongs });
		return Response.json(songs, {
			headers: { "Cache-Control": "public, max-age=300" },
		});
	} catch {
		return Response.json(
			{ error: "Catalog sources returned no songs" },
			{ status: 502, headers: { "Cache-Control": "no-store" } },
		);
	}
};
