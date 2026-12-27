import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, describe, expect, it, vi } from "vitest";

const directories: string[] = [];

afterEach(async () => {
  vi.resetModules();
  vi.unstubAllGlobals();
  vi.doUnmock("node:child_process");
  delete process.env.SIDE_A_AUDIO_CACHE;
  delete process.env.YT_DLP_PATH;
  delete process.env.SIDE_A_URL_WARMUP_MS;
  await Promise.all(directories.splice(0).map(path => rm(path, { recursive: true, force: true })));
});

async function cacheDirectory() {
  const directory = await mkdtemp(join(tmpdir(), "side-a-audio-"));
  directories.push(directory);
  process.env.SIDE_A_AUDIO_CACHE = directory;
  process.env.YT_DLP_PATH = "/fake/yt-dlp";
  process.env.SIDE_A_URL_WARMUP_MS = "0";
  return directory;
}

// Like the real execFile once promisified, a lookup answers with { stdout }.
type Callback = (error: Error | null, result?: string | { stdout: string }, stderr?: string) => void;
const isDownload = (args: string[]) => args.includes("--output");
const resolved = JSON.stringify({ entries: [{ url: "https://media.example/a", ext: "webm", format_id: "251", webpage_url: "https://video.example/watch?v=a", duration: 200 }] });

describe("queued audio preloading", () => {
  it("downloads a song once and reuses the cached file", async () => {
    const directory = await cacheDirectory();
    const execFile = vi.fn((_path, args: string[], _options, callback: Callback) => {
      if (!isDownload(args)) return callback(new Error("no lookup in this test"));
      const template = args[args.indexOf("--output") + 1];
      void writeFile(template.replace("%(ext)s", "webm"), "audio").then(() => callback(null, "", ""));
    });
    vi.doMock("node:child_process", () => ({ execFile }));
    const { preloadSongAudio } = await import("./stream-server");

    const first = await preloadSongAudio("So What", "Miles Davis");
    const second = await preloadSongAudio("So What", "Miles Davis");

    expect(second).toBe(first);
    expect(execFile.mock.calls.filter(([, args]) => isDownload(args))).toHaveLength(1);
    expect(await readdir(directory)).toHaveLength(1);
  });

  it("downloads the exact format the opening seconds came from", async () => {
    await cacheDirectory();
    const execFile = vi.fn((_path, args: string[], _options, callback: Callback) => {
      if (!isDownload(args)) return callback(null, { stdout: resolved });
      const template = args[args.indexOf("--output") + 1];
      void writeFile(template.replace("%(ext)s", "webm"), "audio").then(() => callback(null, "", ""));
    });
    vi.doMock("node:child_process", () => ({ execFile }));
    const { preloadSongAudio } = await import("./stream-server");

    await preloadSongAudio("So What", "Miles Davis");

    const args = execFile.mock.calls.find(([, call]) => isDownload(call))![1] as string[]
    expect(args[args.indexOf("--format") + 1]).toBe("251");
    expect(args.at(-1)).toBe("https://video.example/watch?v=a");
  });
});

describe("opening a song", () => {
  it("starts from the first bytes while the full download is still running", async () => {
    await cacheDirectory();
    let finishDownload: (() => void) | undefined;
    const execFile = vi.fn((_path, args: string[], _options, callback: Callback) => {
      if (!isDownload(args)) return callback(null, { stdout: resolved });
      const template = args[args.indexOf("--output") + 1];
      finishDownload = () => void writeFile(template.replace("%(ext)s", "webm"), "audio").then(() => callback(null, "", ""));
    });
    vi.doMock("node:child_process", () => ({ execFile }));
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => new Response("0123456789", {
      status: 206,
      headers: { "Content-Range": "bytes 0-9/5000" },
    }));
    vi.stubGlobal("fetch", fetchMock);
    const { openSongAudio } = await import("./stream-server");

    const source = await openSongAudio("So What", "Miles Davis");

    expect("head" in source).toBe(true);
    if (!("head" in source)) return;
    expect(source.head.bytes.toString()).toBe("0123456789");
    expect(source.head.total).toBe(5000);
    expect(source.head.ext).toBe("webm");
    expect((fetchMock.mock.calls[0][1].headers as Record<string, string>).Range).toMatch(/^bytes=0-\d+$/);

    await vi.waitFor(() => expect(finishDownload).toBeDefined());
    finishDownload!();
    expect(await source.complete).toMatch(/\.webm$/);
  });

  it("waits for the full file when the opening bytes are unavailable", async () => {
    await cacheDirectory();
    const execFile = vi.fn((_path, args: string[], _options, callback: Callback) => {
      if (!isDownload(args)) return callback(null, { stdout: resolved });
      const template = args[args.indexOf("--output") + 1];
      void writeFile(template.replace("%(ext)s", "webm"), "audio").then(() => callback(null, "", ""));
    });
    vi.doMock("node:child_process", () => ({ execFile }));
    vi.stubGlobal("fetch", vi.fn(async () => new Response("everything", { status: 200 })));
    const { openSongAudio } = await import("./stream-server");

    const source = await openSongAudio("So What", "Miles Davis");

    expect("path" in source && source.path).toMatch(/\.webm$/);
  });
});

const tick = () => new Promise(resolve => setTimeout(resolve));

describe("createLimiter", () => {
  it("runs a bounded number of tasks and lets an urgent one jump the line", async () => {
    const { createLimiter } = await import("./stream-server");
    const limiter = createLimiter(1);
    const order: string[] = [];
    const releases: Array<() => void> = [];
    const task = (name: string) => limiter.run(name, () => new Promise<void>(resolve => {
      order.push(name);
      releases.push(resolve);
    }));

    const all = [task("a"), task("b"), task("c")];
    expect(order).toEqual(["a"]);
    limiter.prioritize("c");
    releases.shift()!();
    await all[0];
    await tick();
    expect(order).toEqual(["a", "c"]);
    releases.shift()!();
    await all[2];
    await tick();
    releases.shift()!();
    await Promise.all(all);
    expect(order).toEqual(["a", "c", "b"]);
  });
});
