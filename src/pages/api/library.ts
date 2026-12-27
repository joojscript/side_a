import type { APIRoute } from "astro";
import { getPersistentLibrary } from "../../music/catalog-service";

// Cheap read of the saved library, used by the cabinet to pick up cover art and
// other details as they are found for local songs.
export const GET: APIRoute = async () => {
  try {
    return Response.json(await getPersistentLibrary(), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Failed to read the saved library", error);
    return Response.json({ error: "The saved library could not be read" }, { status: 500, headers: { "Cache-Control": "no-store" } });
  }
};
