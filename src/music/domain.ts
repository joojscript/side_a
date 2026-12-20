export type SongSource = "demo" | "local" | "remote";

export type PlaybackCapability = "full-track" | "preview" | "metadata-only";

export type Song = {
  id: string;
  title: string;
  artist: string;
  album?: string;
  year?: number;
  genre?: string;
  duration: number;
  artworkUrl?: string;
  audioUrl?: string;
  source: SongSource;
  fileName?: string;
  fileSize?: number;
  mimeType?: string;
  karaoke: boolean;
  art: number;
  metadataStatus?: "local" | "enriched" | "unavailable";
};

export type LocalAudioFile = {
  file: File;
  relativePath?: string;
};

export type LocalMetadata = {
  title?: string;
  artist?: string;
  album?: string;
  year?: number;
  genre?: string;
  duration?: number;
  artworkUrl?: string;
  audioUrl?: string;
};

export const AUDIO_EXTENSIONS = new Set([
  "mp3",
  "wav",
  "m4a",
  "aac",
  "ogg",
  "oga",
  "opus",
  "webm",
  "flac",
]);

export function isAudioFile(file: File): boolean {
  const extension = file.name.split(".").pop()?.toLowerCase() ?? "";
  return file.type.startsWith("audio/") || AUDIO_EXTENSIONS.has(extension);
}

export function titleFromFileName(fileName: string): string {
  const base = fileName
    .replace(/\.[^/.]+$/, "")
    .replace(/[_]+/g, " ")
    .trim();
  const parts = base
    .split(/\s+-\s+/)
    .map((part) => part.trim())
    .filter(Boolean);
  return (parts.length > 1 ? parts.at(-1) : base) || "Untitled track";
}

export function artistFromFileName(fileName: string): string | undefined {
  const base = fileName.replace(/\.[^/.]+$/, "").trim();
  const parts = base
    .split(/\s+-\s+/)
    .map((part) => part.trim())
    .filter(Boolean);
  return parts.length > 1 ? parts[0] : undefined;
}

export function localSongId(file: File, relativePath = ""): string {
  return `local:${relativePath || file.name}:${file.size}:${file.lastModified}`;
}

export function mergeMetadata(local: LocalMetadata, remote: LocalMetadata): LocalMetadata {
  return {
    title: local.title || remote.title,
    artist: local.artist || remote.artist,
    album: local.album || remote.album,
    year: local.year || remote.year,
    genre: local.genre || remote.genre,
    duration: local.duration || remote.duration,
    artworkUrl: local.artworkUrl || remote.artworkUrl,
    audioUrl: local.audioUrl || remote.audioUrl,
  };
}
