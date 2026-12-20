import { describe, expect, it, vi } from "vitest";
import { BrowserAudioPlayer, ItunesMetadataEnricher } from "./adapters";
import { AudiusMetadataEnricher } from "./audius";
import type { Song } from "./domain";

const song: Song = {
  id: "local:one",
  title: "One",
  artist: "Artist",
  duration: 1,
  source: "local",
  audioUrl: "blob:one",
  karaoke: false,
  art: 0,
};

describe("ItunesMetadataEnricher", () => {
  it("keeps iTunes previews out of playback metadata", async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        new Response(
          JSON.stringify({
            results: [
              {
                trackName: "One",
                artistName: "Artist",
                artworkUrl100: "https://img.example/100x100bb.jpg",
                previewUrl: "https://audio.example/preview.m4a",
                trackTimeMillis: 1200,
              },
            ],
          }),
          { status: 200 },
        ),
      );
    const result = await new ItunesMetadataEnricher(fetcher).enrich({
      title: "One",
      artist: "Artist",
    });
    expect(result).toMatchObject({
      audioUrl: undefined,
      artworkUrl: "https://img.example/600x600bb.jpg",
      duration: 1.2,
    });
  });

  it("accepts only complete, ungated Audius streams", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          data: [
            {
              title: "One",
              duration: 120,
              is_streamable: true,
              is_stream_gated: false,
              stream: { url: "https://audio.example/full" },
              user: { name: "Artist" },
            },
            {
              title: "Preview",
              duration: 30,
              is_streamable: true,
              is_stream_gated: true,
              stream: { url: "https://audio.example/gated" },
            },
            {
              title: "Broken",
              duration: 30,
              is_streamable: false,
              stream: { url: "https://audio.example/broken" },
            },
          ],
        }),
        { status: 200 },
      ),
    );
    const result = await new AudiusMetadataEnricher(fetcher).searchSongs("one");
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      title: "One",
      audioUrl: "https://audio.example/full",
      duration: 120,
    });
  });

  it("returns no enrichment for network and malformed responses", async () => {
    const failed = vi.fn<typeof fetch>().mockRejectedValue(new Error("offline"));
    expect(await new ItunesMetadataEnricher(failed).enrich({ title: "One" })).toBeUndefined();
    const malformed = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response(JSON.stringify({ results: [{}] }), { status: 200 }));
    expect(await new ItunesMetadataEnricher(malformed).enrich({ title: "One" })).toBeUndefined();
  });
});

describe("BrowserAudioPlayer", () => {
  it("surfaces media errors without throwing from the event adapter", () => {
    class FakeAudio extends EventTarget {
      currentTime = 0;
      duration = 0;
      ended = false;
      preload = "";
      src = "";
      pause() {}
      load() {}
      play() {
        return Promise.resolve();
      }
      removeAttribute() {}
    }
    vi.stubGlobal("Audio", FakeAudio);
    const player = new BrowserAudioPlayer();
    const events: string[] = [];
    player.subscribe((event) => {
      if (event.type === "error") events.push(event.message);
    });
    const audio = (player as unknown as { audio: HTMLAudioElement }).audio;
    audio.dispatchEvent(new Event("error"));
    expect(events).toEqual(["This audio file could not be played."]);
    player.dispose();
  });
});
