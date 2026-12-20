import { art, clock, hints, icon, menu, number, songRow } from "./display";
import type { Song } from "../music/domain";
import {
  BrowserAudioPlayer,
  BrowserDirectorySource,
  BrowserMetadataReader,
} from "../music/adapters";
import { importSongs } from "../music/library";
import { MusicBrainzEnricher } from "../music/remote";
import { AudiusMetadataEnricher } from "../music/audius";
import { loadCatalog } from "../music/catalog";
import { resolveAuthorizedSource } from "../music/resolver";
import { defaultConfig, type SideAConfig } from "./config";

type View = "library" | "queue" | "playing" | "scores";
type Score = { song: Song; points: number; date: Date };
type Playback = { track: Song; elapsed: number; state: "playing" | "paused" | "stopped" };
const exampleDate = (daysAgo: number) => {
  const date = new Date();
  date.setDate(date.getDate() - daysAgo);
  return date;
};
const dateFormat = new Intl.DateTimeFormat("en", {
  day: "numeric",
  month: "short",
  year: "numeric",
});

export function connect(config: SideAConfig = defaultConfig) {
  const get = (id: string) => document.getElementById(id)!;
  const scores: Score[] = [];
  const queues: [Song[], Song[]] = [[], []];
  const librarySongs: Song[] = [];
  let catalogLoading = true;
  const localUrls = new Set<string>();
  const audio = new BrowserAudioPlayer();
  let importInProgress = false;
  let karaoke = config.defaultMode === "karaoke" && config.karaokeEnabled;
  let view: View = "library";
  let scope: "global" | "song" = "global";
  let index = 0;
  let libraryIndex = 0;
  let playback: Playback | undefined;
  let result: Score | undefined;
  const queue = () => queues[karaoke ? 1 : 0];
  const library = () =>
    karaoke && config.karaokeEnabled ? librarySongs.filter((song) => song.karaoke) : librarySongs;
  const selectedSong = () => library()[libraryIndex] ?? library()[0];
  const ranking = () =>
    scores
      .filter((item) => scope === "global" || item.song === selectedSong())
      .sort((a, b) => b.points - a.points || b.date.getTime() - a.date.getTime());
  const announce = (message: string, status = message) => {
    get("announcement").textContent = message;
    const statusElement = get("live-status");
    if (!statusElement) return;
    const statusWindow = statusElement.parentElement!;
    statusElement.textContent = status.toUpperCase();
    statusWindow.classList.remove("is-overflowing");
    requestAnimationFrame(() => {
      const overflow = statusElement.scrollWidth - statusWindow.clientWidth;
      if (overflow > 0) {
        statusWindow.style.setProperty("--status-overflow", `${overflow}px`);
        statusWindow.classList.add("is-overflowing");
      }
    });
  };
  const playerState = () => playback?.state.toUpperCase() ?? "IDLE";
  // Resolve missing legacy records only from full-track providers.
  const metadataEnrichers = [new AudiusMetadataEnricher()];
  const playableSongs = new Map<string, Promise<Song | undefined>>();

  async function resolveAudio(song: Song): Promise<Song | undefined> {
    if (song.audioUrl) return song;
    if (song.source !== "demo" && song.source !== "remote") return undefined;
    const existing = playableSongs.get(song.id);
    if (existing) return existing;
    const request = Promise.any(
      metadataEnrichers.map((enricher) =>
        enricher.enrich({ title: song.title, artist: song.artist }).then((metadata) => {
          if (!metadata?.audioUrl) throw new Error("No full-track stream");
          return metadata;
        }),
      ),
    )
      .then((metadata) => {
        Object.assign(song, {
          album: metadata.album ?? song.album,
          year: metadata.year ?? song.year,
          genre: metadata.genre ?? song.genre,
          artworkUrl: metadata.artworkUrl ?? song.artworkUrl,
          audioUrl: metadata.audioUrl,
          duration: metadata.duration ?? song.duration,
          metadataStatus: "enriched" as const,
        });
        return song;
      })
      .catch(() => undefined);
    playableSongs.set(song.id, request);
    return request;
  }

  function drawPlayer() {
    const song = playback?.track;
    const elapsed = playback?.elapsed ?? 0;
    const duration = song?.duration ?? 0;
    const progress = duration ? (elapsed / duration) * 100 : 0;
    get("player").innerHTML = `
      <div class="player-song"><div class="disc" aria-hidden="true">${song?.artworkUrl ? `<img src="${song.artworkUrl}" alt="" />` : "<i></i>"}</div><div><strong>${song?.title ?? "Ready to play"}</strong><small>${song?.artist ?? "Select a record"}${song?.album ? ` · ${song.album}` : ""}${song?.year ? ` · ${song.year}` : ""}</small></div></div>
      <div class="meter" aria-hidden="true"><i style="width:${progress}%"></i></div>
      <div class="player-meta"><span>${clock(elapsed)} / ${clock(duration)}</span><span><i></i> ${playerState()}</span></div>`;
  }

  function draw(focus = false) {
    const body = get("selection-body");
    const hadFocus = body.contains(document.activeElement);
    const list = library();
    let heading = "";
    let kicker = "";
    let count = "";

    if (view === "library" || view === "queue") {
      const isQueue = view === "queue";
      const tracks = isQueue ? queue() : list;
      heading = isQueue ? "Play queue" : karaoke ? "Pick a karaoke song" : "Select a record";
      kicker = isQueue
        ? "02 / PLAY QUEUE"
        : karaoke
          ? "01 / KARAOKE LIBRARY"
          : "01 / MUSIC LIBRARY";
      count = `${String(tracks.length).padStart(2, "0")} TRACKS`;
      const emptyMessage = isQueue
        ? `<div class="empty-screen">${icon("queue")}<strong>Nothing in the queue</strong><span>Go to the library and press Enter on a song.</span></div>`
        : `<div class="empty-screen">${icon("record")}<strong>No songs in the library</strong><span>Use Fetch Sources or import local music.</span></div>`;
      body.innerHTML =
        catalogLoading && !tracks.length
          ? `<div class="empty-screen catalog-loading"><span class="loading-spinner" aria-hidden="true"></span><strong>Loading song library…</strong><span>Fetching records from the configured catalog sources.</span></div>`
          : tracks.length
            ? `
        <ul class="track-list" role="listbox" aria-label="${heading}" tabindex="0" aria-activedescendant="track-${index}">
        ${tracks
          .map((song, i) =>
            songRow(
              song,
              i,
              i === index,
              isQueue ? 0 : queue().filter((item) => item === song).length,
              karaoke && !isQueue
                ? scores.filter((item) => item.song === song).sort((a, b) => b.points - a.points)[0]
                    ?.points
                : undefined,
            ),
          )
          .join("")}
        </ul>`
            : emptyMessage;
    } else if (view === "scores") {
      const rows = ranking();
      heading = "Karaoke scoreboard";
      kicker = "04 / HIGH SCORES";
      count = `${String(rows.length).padStart(2, "0")} SCORES`;
      body.innerHTML = `
        <div class="score-scope"><span class="${scope === "global" ? "active-scope" : ""}">ALL SONGS</span><span class="${scope === "song" ? "active-scope" : ""}">THIS SONG</span>${scope === "song" ? `<strong>${selectedSong().title}</strong>` : ""}</div>
        <p class="score-note">Demo scores · this session only</p>
        ${
          rows.length
            ? `<ul class="score-list" tabindex="0" role="listbox" aria-label="Ranked scores" aria-activedescendant="score-${index}">${rows
                .map(
                  ({ song, points, date }, i) => `
          <li role="option" id="score-${i}" aria-selected="${i === index}" class="score-row ${i === index ? "is-selected" : ""}">
          <span class="accent">${number(i)}</span><span><strong>${song.title}</strong><small>${dateFormat.format(date)}</small></span><strong>${points} <small>PTS</small></strong></li>`,
                )
                .join("")}</ul>`
            : '<div class="empty-screen"><strong>No scores for this song</strong><span>Finish a demo performance to post a result.</span></div>'
        }`;
    } else {
      const track = playback?.track;
      heading = result ? "Performance result" : "Now playing";
      kicker = result ? "03 / KARAOKE RESULT" : "03 / PLAYER";
      count = result ? "SCORE" : playerState();
      body.innerHTML = result
        ? `
        <div class="performance"><div class="performance-art">${icon("score")}</div><strong class="result-score">${result.points}<small> / 100</small></strong>
        <h3>${result.song.title}</h3><p>${dateFormat.format(result.date)} · Demo result</p><p>Saved to the scoreboard for this session.</p></div>`
        : `<div class="performance"><div class="performance-art">${track ? art(track) : icon(karaoke ? "mic" : "record")}</div>
        <h3>${track?.title ?? "Ready when you are"}</h3><p>${track ? `${track.artist} · ${track.year}` : "Select a song or start the queue."}</p>
        <p id="play-time">${track ? `${clock(playback!.elapsed)} / ${clock(track.duration)}` : ""}</p><p class="demo-note">Demo playback · no audio${karaoke ? " or microphone" : ""}</p></div>`;
    }

    get("mode").innerHTML =
      `<span class="lamp"></span> ${karaoke ? "KARAOKE MODE" : "JUKEBOX MODE"}`;
    get("mode").closest(".machine")!.classList.toggle("karaoke", karaoke);
    get("view-title").textContent = heading;
    get("view-kicker").textContent = kicker;
    get("view-count").textContent = count;
    get("menu-list").innerHTML = menu(karaoke, view);
    get("hints").innerHTML = hints(karaoke, view);
    get("queue-count").textContent = String(queue().length).padStart(2, "0");
    get("queue-preview").innerHTML = queue().length
      ? `<ol>${queue()
          .slice(0, 2)
          .map(
            (item, i) =>
              `<li><span class="accent">${number(i)}</span><strong>${item.title}</strong></li>`,
          )
          .join("")}${queue().length > 2 ? `<li>+${queue().length - 2} more</li>` : ""}</ol>`
      : `<div class="queue-empty"><strong>Queue is empty</strong><small>Press Enter to add a ${karaoke ? "song" : "record"}.</small></div>`;
    drawPlayer();
    if (focus || hadFocus) {
      const listbox = body.querySelector<HTMLElement>('[role="listbox"]');
      listbox?.focus({ preventScroll: true });
      const active = listbox?.querySelector<HTMLElement>('[aria-selected="true"]');
      if (active && listbox) {
        const top = active.getBoundingClientRect().top - listbox.getBoundingClientRect().top;
        listbox.scrollTop = Math.max(0, top + active.offsetHeight - listbox.clientHeight);
      }
    }
  }

  function open(next: View) {
    view = next;
    if (view === "scores") scope = "global";
    index = next === "library" ? libraryIndex : 0;
    draw(true);
    announce(get("view-title").textContent ?? "");
  }

  async function togglePlay() {
    result = undefined;
    if (playback) {
      if (playback.state === "playing") {
        audio.pause();
        playback.state = "paused";
      } else {
        try {
          await audio.play();
          playback.state = "playing";
        } catch {
          announce("Unable to play this audio source.");
        }
      }
    } else {
      const track = queue().shift() ?? selectedSong();
      if (!track) return;
      announce(`Loading ${track.title}…`, "Starting playback");
      if (!track.audioUrl) {
        announce(
          `Preparing audio for ${track.title}… Press Space again when it is ready.`,
          "Preparing audio",
        );
        if (!playableSongs.has(track.id)) {
          void resolveAudio(track).then((readyTrack) => {
            if (readyTrack) {
              draw();
              announce(`${readyTrack.title} is ready. Press Space to play.`, "Ready to play");
            } else
              announce(
                `${track.title} could not be found in the online catalog. Import a local file instead.`,
                "Audio unavailable",
              );
          });
        }
        draw();
        return;
      }
      // The preview URL is already resolved, so play stays inside this keypress.
      const playableTrack = track;
      playback = { track: playableTrack, elapsed: 0, state: "playing" };
      if (view === "queue") index = Math.min(index, Math.max(0, queue().length - 1));
      try {
        // Keep load and play in the original keypress task so browsers retain
        // the user's media gesture. Awaiting a network lookup here loses it.
        void audio.load(playableTrack);
        await audio.play();
      } catch {
        playback.state = "stopped";
        announce(
          `${track.title} could not be started. Try Space again or import the audio file.`,
          "Playback failed",
        );
      }
    }
    if (playback)
      announce(
        `${playerState()}: ${playback.track.title}`,
        playback.state === "playing" ? "Playing" : playerState(),
      );
    draw();
  }

  function finish() {
    if (!playback) return;
    if (karaoke) {
      result = {
        song: playback.track,
        points: 78 + ((playback.track.art * 3 + scores.length) % 21),
        date: new Date(),
      };
      scores.push(result);
      playback = undefined;
      open("playing");
      announce(`Demo score: ${result.points} points for ${result.song.title}`);
      return;
    }
    const next = queue().shift();
    playback = next ? { track: next, elapsed: 0, state: "playing" } : undefined;
    if (next) {
      void resolveAudio(next).then((playableTrack) => {
        if (!playableTrack) {
          playback = undefined;
          announce(`${next.title} has no playable audio.`, "Playback failed");
          draw();
          return;
        }
        playback = { track: playableTrack, elapsed: 0, state: "playing" };
        return audio
          .load(playableTrack)
          .then(() => audio.play())
          .catch(() => announce(`Unable to play ${next.title}.`, "Playback failed"));
      });
    }
    if (view === "queue") index = Math.min(index, Math.max(0, queue().length - 1));
    draw();
  }

  audio.subscribe((event) => {
    if (!playback) return;
    if (event.type === "time") {
      playback.elapsed = event.elapsed;
      if (event.duration && !playback.track.duration) playback.track.duration = event.duration;
    }
    if (event.type === "state") playback.state = event.state;
    if (event.type === "error") {
      playback.state = "stopped";
      announce(event.message);
    }
    if (event.type === "ended") finish();
    draw();
  });

  const importButton = get("import-songs");
  const resolveButton = get("resolve-song");
  const fileInput = get("song-files") as HTMLInputElement;
  resolveButton.addEventListener("click", async () => {
    const track = selectedSong();
    if (!track) {
      announce("Select a song before resolving audio.", "Select a song");
      return;
    }
    const sourceUrl = window.prompt("Paste an authorized source URL for this song:");
    if (!sourceUrl?.trim()) return;
    announce(`Resolving ${track.title}…`, "Resolving audio");
    try {
      const resolved = await resolveAuthorizedSource(track, sourceUrl.trim());
      Object.assign(track, {
        audioUrl: resolved.audioUrl,
        duration: resolved.duration ?? track.duration,
        album: resolved.album ?? track.album,
        artist: resolved.artist ?? track.artist,
        title: resolved.title ?? track.title,
        artworkUrl: resolved.artworkUrl ?? track.artworkUrl,
        metadataStatus: "enriched" as const,
      });
      announce(`${track.title} is ready to play.`, "Audio ready");
      draw();
    } catch (error) {
      announce(error instanceof Error ? error.message : "The audio could not be resolved.", "Resolve failed");
    }
  });
  const fetchCatalog = async (force = false) => {
    if (catalogLoading && librarySongs.length) return;
    catalogLoading = true;
    draw();
    announce("Fetching catalog sources…", "Fetching songs");
    try {
      const fetched = await loadCatalog(
        {
          queries: config.catalogQueries,
          replaceSources: config.replaceCatalogSources,
          cacheMinutes: config.catalogCacheMinutes,
          maxSongs: config.catalogMaxSongs,
        },
        undefined,
        force,
        (song, source) => {
          if (!librarySongs.some((existing) => existing.id === song.id)) {
            librarySongs.push(song);
            draw();
          }
          announce(`Loaded ${librarySongs.length} songs · ${source}`, "Songs arriving");
        },
      );
      announce(`Loaded ${fetched.length} songs from the catalog.`, "Songs ready");
    } catch {
      announce(
        "The catalog could not be loaded. Import local music or try again.",
        "Catalog unavailable",
      );
    } finally {
      catalogLoading = false;
      draw();
    }
  };
  get("fetch-songs").addEventListener("click", () => void fetchCatalog(true));
  importButton.addEventListener("click", () => fileInput.click());
  fileInput.addEventListener("change", async () => {
    if (importInProgress) return;
    importInProgress = true;
    announce("Scanning local music…", "Scanning music");
    try {
      const files = Array.from(fileInput.files ?? []).filter((file) => file.size > 0);
      const source = {
        select: async () =>
          files.map((file) => ({
            file,
            relativePath: (file as File & { webkitRelativePath?: string }).webkitRelativePath,
          })),
      };
      const result = await importSongs(
        {
          source,
          reader: new BrowserMetadataReader(),
          enrichers: [new AudiusMetadataEnricher(), new MusicBrainzEnricher()],
        },
        (song) => {
          const existing = librarySongs.findIndex((item) => item.id === song.id);
          if (existing >= 0) {
            const previous = librarySongs[existing];
            if (previous.audioUrl?.startsWith("blob:") && previous.audioUrl !== song.audioUrl)
              URL.revokeObjectURL(previous.audioUrl);
            librarySongs[existing] = song;
          } else librarySongs.push(song);
          if (song.audioUrl?.startsWith("blob:")) localUrls.add(song.audioUrl);
          draw();
        },
      );
      announce(
        `Imported ${result.imported} local track${result.imported === 1 ? "" : "s"}. Metadata providers were queried in parallel.`,
        "Music ready",
      );
    } finally {
      importInProgress = false;
      fileInput.value = "";
    }
  });

  window.addEventListener("keydown", (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;
    const key = event.key.toLowerCase();
    if (
      ![
        "1",
        "2",
        "3",
        "4",
        "k",
        "x",
        "d",
        " ",
        "escape",
        "enter",
        "delete",
        "backspace",
        "arrowup",
        "arrowdown",
        "arrowleft",
        "arrowright",
      ].includes(key)
    )
      return;
    event.preventDefault();
    if (event.repeat && !key.startsWith("arrow")) return;

    if (key === "k") {
      if (playback && playback.state !== "stopped") queue().unshift(playback.track);
      karaoke = !karaoke;
      playback = undefined;
      result = undefined;
      libraryIndex = 0;
      open("library");
      announce(karaoke ? "Karaoke mode" : "Jukebox mode");
    } else if (key === "1" || key === "escape") open("library");
    else if (key === "2") open("queue");
    else if (key === "3") open("playing");
    else if (key === "4" && karaoke) open("scores");
    else if (key === "d" && karaoke && view === "playing" && playback?.state === "playing")
      finish();
    else if (key === " ") togglePlay();
    else if (key === "x" && playback) {
      audio.stop();
      playback.elapsed = 0;
      playback.state = "stopped";
      draw();
      announce("Playback stopped");
    } else if (key === "arrowup" || key === "arrowdown") {
      const length =
        view === "library"
          ? library().length
          : view === "queue"
            ? queue().length
            : view === "scores"
              ? ranking().length
              : 0;
      if (!length) return;
      index = (index + (key === "arrowup" ? -1 : 1) + length) % length;
      if (view === "library") libraryIndex = index;
      draw(true);
    } else if ((key === "arrowleft" || key === "arrowright") && view === "scores") {
      scope = key === "arrowleft" ? "global" : "song";
      index = 0;
      draw(true);
    } else if (key === "enter" && view === "library") {
      const song = selectedSong();
      queue().push(song);
      draw();
      announce(`${song.title} added to queue. ${queue().length} tracks queued.`);
    } else if ((key === "delete" || key === "backspace") && view === "queue" && queue().length) {
      const [removed] = queue().splice(index, 1);
      index = Math.max(0, Math.min(index, queue().length - 1));
      draw(true);
      announce(`${removed.title} removed from queue`);
    }
  });

  draw();
  // Auto-fetch only when no local or cached records are available. A local
  // import populates the library first, so it never triggers a remote fetch.
  void fetchCatalog();
  window.addEventListener(
    "beforeunload",
    () => {
      audio.dispose();
      localUrls.forEach((url) => URL.revokeObjectURL(url));
    },
    { once: true },
  );
}
