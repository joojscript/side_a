import type { APIRoute } from "astro";
import { localAudioResponse } from "../../music/local-server";

export const GET: APIRoute = async ({ url, request }) => {
  const id = url.searchParams.get("id");
  if (!id?.startsWith("local:")) return new Response("A valid local song id is required", { status: 400 });
  try {
    return await localAudioResponse(id, request);
  } catch (error) {
    console.error("Failed to serve local song", error);
    return new Response("Local song unavailable", { status: 404 });
  }
};
