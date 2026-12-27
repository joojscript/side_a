import type { Song } from "../music/domain";

export type LibraryGrouping = "alphabetical" | "artist" | "genre";
export const libraryGroupings: readonly LibraryGrouping[] = ["alphabetical", "artist", "genre"];

const collator = new Intl.Collator("en", { sensitivity: "base", numeric: true });
const sourceRank = (song: Song) => song.source === "local" ? 0 : 1;
const text = (value: string | undefined, fallback: string) => value?.trim() || fallback;

export const groupingLabel = (grouping: LibraryGrouping) => ({
  alphabetical: "A–Z",
  artist: "ARTIST",
  genre: "GENRE",
})[grouping];

export const groupName = (song: Song, grouping: LibraryGrouping) => {
  if (grouping === "artist") return text(song.artist, "Unknown artist");
  if (grouping === "genre") return text(song.genre, "Unknown genre");
  const first = text(song.title, "#")[0]?.toLocaleUpperCase("en-US") ?? "#";
  return /[A-Z0-9]/.test(first) ? first : "#";
};

export function sortLibrarySongs(songs: readonly Song[], grouping: LibraryGrouping): Song[] {
  return [...songs].sort((left, right) => {
    const source = sourceRank(left) - sourceRank(right);
    if (source) return source;
    const group = collator.compare(groupName(left, grouping), groupName(right, grouping));
    if (group) return group;
    if (grouping !== "artist") {
      const artist = collator.compare(left.artist, right.artist);
      if (grouping === "genre" && artist) return artist;
    }
    const title = collator.compare(left.title, right.title);
    return title || collator.compare(left.artist, right.artist);
  });
}

export function groupedLibrarySongs(songs: readonly Song[], grouping: LibraryGrouping) {
  const sorted = sortLibrarySongs(songs, grouping);
  return sorted.map((song, index) => {
    const source = song.source === "local" ? "LOCAL" : "ONLINE";
    const group = groupName(song, grouping);
    const previous = sorted[index - 1];
    const startsGroup = !previous || previous.source !== song.source || groupName(previous, grouping) !== group;
    return { song, heading: startsGroup ? `${source} · ${group}` : undefined };
  });
}
