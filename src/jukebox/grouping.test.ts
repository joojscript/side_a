import { describe, expect, it } from "vitest";
import type { Song } from "../music/domain";
import { groupedLibrarySongs, sortLibrarySongs } from "./grouping";

const song = (title: string, artist: string, source: Song["source"], genre?: string): Song => ({
  id: `${source}:${title}`, title, artist, genre, duration: 0, source, karaoke: true, art: 0,
});
const songs = [
  song("Alpha", "Zed", "remote", "Rock"),
  song("Zulu", "Beta", "local", "Jazz"),
  song("Beta", "Alpha", "local", "Rock"),
  song("Gamma", "Able", "remote", "Jazz"),
];

describe("library grouping", () => {
  it("always places local songs before online songs", () => {
    expect(sortLibrarySongs(songs, "alphabetical").map(item => item.title)).toEqual(["Beta", "Zulu", "Alpha", "Gamma"]);
    expect(sortLibrarySongs(songs, "artist").map(item => item.title)).toEqual(["Beta", "Zulu", "Gamma", "Alpha"]);
    expect(sortLibrarySongs(songs, "genre").map(item => item.title)).toEqual(["Zulu", "Beta", "Gamma", "Alpha"]);
  });

  it("emits source-aware group headings", () => {
    expect(groupedLibrarySongs(songs, "genre").map(item => item.heading)).toEqual([
      "LOCAL · Jazz", "LOCAL · Rock", "ONLINE · Jazz", "ONLINE · Rock",
    ]);
  });
});
