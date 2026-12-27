import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, describe, expect, it } from "vitest";
import { localAudioResponse, scanLocalSongs } from "./local-server";

const directories: string[] = [];
afterEach(async () => Promise.all(directories.splice(0).map(path => rm(path, { recursive: true, force: true }))));

describe("local song directory", () => {
  it("scans supported audio recursively and serves ranges", async () => {
    const root = await mkdtemp(join(tmpdir(), "side-a-local-"));
    directories.push(root);
    await mkdir(join(root, "album"));
    await writeFile(join(root, "album", "Artist - Song.mp3"), "audio-data");
    await writeFile(join(root, "notes.txt"), "ignore");

    const songs = await scanLocalSongs(root);
    expect(songs).toHaveLength(1);
    expect(songs[0]).toMatchObject({ title: "Song", artist: "Artist", source: "local", fileName: "album/Artist - Song.mp3" });

    const response = await localAudioResponse(songs[0].id, new Request("http://localhost", { headers: { Range: "bytes=1-4" } }));
    expect(response.status).toBe(206);
    expect(await response.text()).toBe("udio");
  });
});
