import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, describe, expect, it, vi } from "vitest";

const directories: string[] = [];

afterEach(async () => {
  vi.resetModules();
  delete process.env.SIDE_A_AUDIO_CACHE;
  delete process.env.YT_DLP_PATH;
  await Promise.all(directories.splice(0).map(path => rm(path, { recursive: true, force: true })));
});

describe("queued audio preloading", () => {
  it("downloads a song once and reuses the cached file", async () => {
    const directory = await mkdtemp(join(tmpdir(), "side-a-audio-"));
    directories.push(directory);
    process.env.SIDE_A_AUDIO_CACHE = directory;
    process.env.YT_DLP_PATH = "/fake/yt-dlp";
    const execFile = vi.fn((_path, args: string[], _options, callback) => {
      const template = args[args.indexOf("--output") + 1];
      void writeFile(template.replace("%(ext)s", "webm"), "audio").then(() => callback(null, "", ""));
    });
    vi.doMock("node:child_process", () => ({ execFile }));
    const { preloadSongAudio } = await import("./stream-server");

    const first = await preloadSongAudio("So What", "Miles Davis");
    const second = await preloadSongAudio("So What", "Miles Davis");

    expect(second).toBe(first);
    expect(execFile).toHaveBeenCalledTimes(1);
    expect(await readdir(directory)).toHaveLength(1);
  });
});
