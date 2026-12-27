import type { Song } from "../music/domain";
import { createTranslator, normalizeLocale, type AppLocale, type Translate } from "../i18n";

export type LibraryGrouping = "alphabetical" | "artist" | "genre";
export const libraryGroupings: readonly LibraryGrouping[] = ["alphabetical", "artist", "genre"];
const sourceRank = (song: Song) => song.source === "local" ? 0 : 1;
const text = (value: string | undefined, fallback: string) => value?.trim() || fallback;

export const groupingLabel = (grouping: LibraryGrouping, t: Translate = createTranslator('en-US').t) => ({
  alphabetical: t("library.group.alphabetical"),
  artist: t("library.group.artist"),
  genre: t("library.group.genre"),
})[grouping];

export const groupName = (song: Song, grouping: LibraryGrouping, locale: AppLocale = "en-US", t: Translate = createTranslator(locale).t) => {
  if (grouping === "artist") return text(song.artist, t("library.group.unknownArtist"));
  if (grouping === "genre") return text(song.genre, t("library.group.unknownGenre"));
  const first = Array.from(text(song.title, "#"))[0]?.toLocaleUpperCase(locale) ?? "#";
  return /[\p{L}\p{N}]/u.test(first) ? first : "#";
};

export function sortLibrarySongs(songs: readonly Song[], grouping: LibraryGrouping, inputLocale: unknown = "en-US", t?: Translate): Song[] {
  const locale = normalizeLocale(inputLocale);
  const translate = t ?? createTranslator(locale).t;
  const collator = new Intl.Collator(locale, { sensitivity: "base", numeric: true });
  return [...songs].sort((left, right) => {
    const source = sourceRank(left) - sourceRank(right);
    if (source) return source;
    const group = collator.compare(groupName(left, grouping, locale, translate), groupName(right, grouping, locale, translate));
    if (group) return group;
    if (grouping !== "artist") {
      const artist = collator.compare(left.artist, right.artist);
      if (grouping === "genre" && artist) return artist;
    }
    const title = collator.compare(left.title, right.title);
    return title || collator.compare(left.artist, right.artist);
  });
}

export function groupedLibrarySongs(songs: readonly Song[], grouping: LibraryGrouping, inputLocale: unknown = "en-US", t?: Translate) {
  const locale = normalizeLocale(inputLocale);
  const translate = t ?? createTranslator(locale).t;
  const sorted = sortLibrarySongs(songs, grouping, locale, translate);
  return sorted.map((song, index) => {
    const source = song.source === "local" ? translate("library.local") : translate("library.online");
    const group = groupName(song, grouping, locale, translate);
    const previous = sorted[index - 1];
    const startsGroup = !previous || previous.source !== song.source || groupName(previous, grouping, locale, translate) !== group;
    return { song, heading: startsGroup ? `${source} · ${group}` : undefined };
  });
}
