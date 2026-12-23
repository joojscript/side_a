import {
	artistFromFileName,
	isAudioFile,
	type LocalAudioFile,
	type LocalMetadata,
	type Song,
	titleFromFileName,
} from "./domain";
import type {
	AudioPlayerPort,
	MetadataEnricherPort,
	MetadataReaderPort,
	PlaybackEvent,
	SongSourcePort,
} from "./ports";

export class BrowserFileSource implements SongSourcePort {
	async select(): Promise<readonly LocalAudioFile[]> {
		return new Promise((resolve) => {
			const input = document.createElement("input");
			input.type = "file";
			input.accept = "audio/*,.mp3,.wav,.m4a,.aac,.ogg,.oga,.opus,.webm,.flac";
			input.multiple = true;
			input.onchange = () => {
				const files = Array.from(input.files ?? []).filter(isAudioFile);
				input.remove();
				resolve(
					files.map((file) => ({
						file,
						relativePath: (file as File & { webkitRelativePath?: string })
							.webkitRelativePath,
					})),
				);
			};
			input.oncancel = () => {
				input.remove();
				resolve([]);
			};
			input.click();
		});
	}
}

export class BrowserDirectorySource implements SongSourcePort {
	async select(): Promise<readonly LocalAudioFile[]> {
		const picker = (
			window as Window & {
				showDirectoryPicker?: () => Promise<FileSystemDirectoryHandle>;
			}
		).showDirectoryPicker;
		if (!picker) return new BrowserFileSource().select();
		try {
			const root = await picker();
			const files: LocalAudioFile[] = [];
			const visit = async (
				directory: FileSystemDirectoryHandle,
				path: string,
			) => {
				const entries = (
					directory as FileSystemDirectoryHandle & {
						values: () => AsyncIterable<FileSystemHandle>;
					}
				).values();
				for await (const entry of entries) {
					const entryPath = path ? `${path}/${entry.name}` : entry.name;
					if (entry.kind === "file") {
						const file = await (entry as FileSystemFileHandle).getFile();
						if (isAudioFile(file))
							files.push({ file, relativePath: entryPath });
					} else if (entry.kind === "directory") {
						await visit(entry as FileSystemDirectoryHandle, entryPath);
					}
				}
			};
			await visit(root, "");
			return files;
		} catch {
			return [];
		}
	}
}

function readDuration(file: File): Promise<number | undefined> {
	return new Promise((resolve) => {
		const url = URL.createObjectURL(file);
		const audio = new Audio();
		audio.preload = "metadata";
		const cleanup = (duration?: number) => {
			URL.revokeObjectURL(url);
			audio.removeAttribute("src");
			resolve(duration);
		};
		audio.onloadedmetadata = () =>
			cleanup(Number.isFinite(audio.duration) ? audio.duration : undefined);
		audio.onerror = () => cleanup();
		audio.src = url;
	});
}

export class BrowserMetadataReader implements MetadataReaderPort {
	async read(file: File): Promise<LocalMetadata> {
		return {
			title: titleFromFileName(file.name),
			artist: artistFromFileName(file.name),
			duration: await readDuration(file),
		};
	}
}

type ItunesResult = {
	trackName?: string;
	artistName?: string;
	collectionName?: string;
	artworkUrl100?: string;
	previewUrl?: string;
	releaseDate?: string;
	trackTimeMillis?: number;
	primaryGenreName?: string;
};
const isSafeHttpsUrl = (value?: string): value is string => {
	try {
		return Boolean(value && new URL(value).protocol === "https:");
	} catch {
		return false;
	}
};

const upgradeArtworkUrl = (value?: string) =>
	value?.replace(/100x100bb/, "600x600bb");

export class ItunesMetadataEnricher implements MetadataEnricherPort {
	constructor(private readonly fetcher: typeof fetch = fetch) {}
	private async search(term: string, limit: number): Promise<LocalMetadata[]> {
		const url = `https://itunes.apple.com/search?${new URLSearchParams({
			term: term.trim().replace(/^["']|["']$/g, ""),
			country: "US",
			entity: "song",
			limit: String(limit),
		})}`;
		try {
			const response = await this.fetcher(url, {
				headers: {
					Accept: "application/json",
					// Browser requests cannot set User-Agent; avoid the CORS preflight it triggers.

				},
				signal: AbortSignal.timeout(5000),
			});
			if (!response.ok) return [];
			const data = (await response.json()) as { results?: ItunesResult[] };
			return (data.results ?? []).flatMap((result) =>
				result.trackName
					? [
							{
								title: result.trackName,
								artist: result.artistName,
								album: result.collectionName,
								artworkUrl: upgradeArtworkUrl(result.artworkUrl100),
								audioUrl: isSafeHttpsUrl(result.previewUrl)
									? result.previewUrl
									: undefined,
								year: result.releaseDate
									? Number(result.releaseDate.slice(0, 4))
									: undefined,
								duration: result.trackTimeMillis
									? result.trackTimeMillis / 1000
									: undefined,
								genre: result.primaryGenreName,
							},
						]
					: [],
			);
		} catch {
			return [];
		}
	}
	async searchSongs(term: string, limit = 10): Promise<LocalMetadata[]> {
		return this.search(term, limit);
	}
	async enrich(metadata: LocalMetadata): Promise<LocalMetadata | undefined> {
		if (!metadata.title) return undefined;
		return (
			await this.search(
				[metadata.artist, metadata.title].filter(Boolean).join(" "),
				1,
			)
		)[0];
	}
}

export class BrowserAudioPlayer implements AudioPlayerPort {
	private readonly audio = new Audio();
	private readonly listeners = new Set<(event: PlaybackEvent) => void>();
	private currentUrl?: string;
	constructor() {
		this.audio.addEventListener("loadedmetadata", () =>
			this.emit({ type: "loaded", duration: this.audio.duration }),
		);
		this.audio.addEventListener("timeupdate", () =>
			this.emit({
				type: "time",
				elapsed: this.audio.currentTime,
				duration: this.audio.duration,
			}),
		);
		this.audio.addEventListener("play", () =>
			this.emit({ type: "state", state: "playing" }),
		);
		this.audio.addEventListener("pause", () =>
			this.emit({
				type: "state",
				state: this.audio.ended ? "stopped" : "paused",
			}),
		);
		// `loadedmetadata` and the first `timeupdate` can fire before any sound is
		// audible on a piped stream, so buffering is tracked by the media element's
		// own waiting/playing events instead.
		this.audio.addEventListener("waiting", () =>
			this.emit({ type: "buffering", buffering: true }),
		);
		this.audio.addEventListener("playing", () =>
			this.emit({ type: "buffering", buffering: false }),
		);
		this.audio.addEventListener("ended", () => this.emit({ type: "ended" }));
		this.audio.addEventListener("error", () =>
			this.emit({
				type: "error",
				message: "This audio file could not be played.",
			}),
		);
	}
	private emit(event: PlaybackEvent) {
		this.listeners.forEach((listener) => listener(event));
	}
	async load(song: Song) {
		this.audio.pause();
		if (this.currentUrl?.startsWith("blob:"))
			URL.revokeObjectURL(this.currentUrl);
		this.currentUrl = song.audioUrl;
		if (!song.audioUrl) throw new Error("This record has no audio source.");
		this.audio.src = song.audioUrl;
		this.audio.load();
	}
	async play() {
		await this.audio.play();
	}
	pause() {
		this.audio.pause();
	}
	stop() {
		this.audio.pause();
		this.audio.currentTime = 0;
		this.emit({ type: "state", state: "stopped" });
	}
	subscribe(listener: (event: PlaybackEvent) => void) {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	}
	dispose() {
		this.stop();
		if (this.currentUrl?.startsWith("blob:"))
			URL.revokeObjectURL(this.currentUrl);
		this.audio.removeAttribute("src");
		this.listeners.clear();
	}
}
