/**
 * Grades singing from microphone pitch frames. There is no reference melody to
 * compare against, so this grades what can be heard directly:
 *
 * - **pitch**: whether sustained notes land on a note of the scale (relative
 *   to the singer's own tuning) and hold steady, rather than wandering;
 * - **timing**: how soon a singer starts each lyric line after it begins;
 * - **lyrics**: how much of each line was actually sung.
 *
 * It is pure: frames in, report out, so it runs identically live and at the
 * end of a song.
 */

export type PitchFrame = {
  /** Song time in seconds. */
  time: number
  frequency: number | null
  confidence: number
  rms: number
}

/** A stretch of the song during which one lyric line should be sung. */
export type LyricWindow = { start: number; end: number; text: string; targetHz?: number }

export type SingerReport = {
  name: string
  /** 0-100, the grade. */
  score: number
  pitch: number
  /** Absent when the song has no timed lyrics to measure against. */
  timing?: number
  lyrics: number
  voicedSeconds: number
  lines: { hit: number; total: number }
  notes: number
}

export type AnalysisOptions = {
  /** Only grade up to this song time, for a live score. */
  until?: number
}

export const FRAME_SECONDS = 0.05
const MIN_PITCH_CONFIDENCE = 0.8
const MIN_RMS = 0.02
const MAX_NOISE_FLOOR = 0.03
/** A voiced gap this short does not end a note. */
const NOTE_GAP_SECONDS = 0.12
const MIN_NOTE_SECONDS = 0.2
const NEW_NOTE_SEMITONES = 1
/** A line counts as sung when voice covers at least this share of it. */
const LINE_HIT_COVERAGE = 0.3
/** Share of a line that makes it fully sung; people breathe and pause. */
const LINE_FULL_COVERAGE = 0.55
const MIN_LINE_SECONDS = 0.8

const clamp = (value: number, min = 0, max = 1) => Math.min(max, Math.max(min, value))
const midiOf = (hz: number) => 69 + 12 * Math.log2(hz / 440)
const median = (values: number[]) => {
  if (!values.length) return 0
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)]
}

type Tagged = PitchFrame & { active: boolean; voiced: boolean }

/**
 * Marks which frames carry a singing voice. The gate follows a slowly rising
 * noise floor, so room noise and a quiet backing track leaking into the mic
 * are not mistaken for singing, while a loud singer is not gated out.
 */
function gate(frames: readonly PitchFrame[]): Tagged[] {
  let floor = 0.01
  return frames.map(frame => {
    floor = frame.rms < floor ? Math.max(0.002, frame.rms) : Math.min(MAX_NOISE_FLOOR, floor + (frame.rms - floor) * 0.003)
    const active = frame.rms > Math.max(MIN_RMS, floor * 2.5)
    const voiced = active && frame.frequency !== null && frame.confidence >= MIN_PITCH_CONFIDENCE
    return { ...frame, active, voiced }
  })
}

type Note = { start: number; seconds: number; midi: number; spreadCents: number }

/** Sustained notes: runs of voiced frames, split where the pitch jumps to a new note. */
function notesOf(frames: readonly Tagged[]): Note[] {
  const notes: Note[] = []
  let run: Array<{ time: number; midi: number }> = []
  const close = () => {
    const seconds = run.length * FRAME_SECONDS
    if (seconds >= MIN_NOTE_SECONDS) {
      const midi = median(run.map(item => item.midi))
      const deviations = run.map(item => Math.abs(item.midi - midi) * 100)
      notes.push({ start: run[0].time, seconds, midi, spreadCents: Math.sqrt(deviations.reduce((sum, value) => sum + value * value, 0) / run.length) })
    }
    run = []
  }
  const voiced = frames.filter(frame => frame.voiced)
  // A single stray frame (an octave slip) would split a note; the median of three removes it.
  const midis = voiced.map(frame => midiOf(frame.frequency!))
  const smooth = midis.map((value, index) => median(midis.slice(Math.max(0, index - 1), index + 2)))
  voiced.forEach((frame, index) => {
    const previous = run.at(-1)
    const gap = previous ? frame.time - previous.time : 0
    if (previous && (gap > NOTE_GAP_SECONDS + FRAME_SECONDS / 2 || Math.abs(smooth[index] - previous.midi) > NEW_NOTE_SEMITONES)) close()
    run.push({ time: frame.time, midi: smooth[index] })
  })
  close()
  return notes
}

/** The singer's own tuning: how far, on average, their notes sit from the equal-tempered scale. */
function tuningOffset(notes: readonly Note[]): number {
  if (notes.length < 3) return 0
  let sin = 0
  let cos = 0
  for (const note of notes) {
    const angle = 2 * Math.PI * (note.midi - Math.floor(note.midi))
    sin += Math.sin(angle) * note.seconds
    cos += Math.cos(angle) * note.seconds
  }
  const offset = Math.atan2(sin, cos) / (2 * Math.PI)
  return offset > 0.5 ? offset - 1 : offset
}

function pitchQuality(notes: readonly Note[]): number {
  if (!notes.length) return 0
  const offset = tuningOffset(notes)
  let total = 0
  let seconds = 0
  for (const note of notes) {
    const shifted = note.midi - offset
    const off = Math.abs(shifted - Math.round(shifted)) * 100
    const tuned = clamp(1 - (off - 10) / 30)
    // Held notes wobble a little (vibrato); a siren or speech-like slide does not hold a note at all.
    const steady = note.spreadCents <= 40 ? 1 : clamp(1 - (note.spreadCents - 40) / 80, 0.25, 1)
    total += tuned * steady * note.seconds
    seconds += note.seconds
  }
  return total / seconds
}

type Line = { start: number; end: number; coverage: number; onset?: number }

function lineStats(frames: readonly Tagged[], windows: readonly LyricWindow[], until: number): Line[] {
  const lines: Line[] = []
  for (const window of windows) {
    if (window.end - window.start < MIN_LINE_SECONDS || window.end > until) continue
    const inside = frames.filter(frame => frame.time >= window.start && frame.time < window.end)
    const active = inside.filter(frame => frame.active)
    const onset = frames.find(frame => frame.active && frame.time >= window.start - 0.5 && frame.time < window.end)
    lines.push({
      start: window.start,
      end: window.end,
      coverage: active.length * FRAME_SECONDS / (window.end - window.start),
      onset: onset ? onset.time - window.start : undefined,
    })
  }
  return lines
}

const onsetQuality = (delay: number) => (delay <= 0.6 ? 1 : clamp(1 - (delay - 0.6) / 1.4))

/** Grades one singer's frames against the song's lyric lines. */
export function analyzeSinging(frames: readonly PitchFrame[], windows: readonly LyricWindow[], { until = Infinity }: AnalysisOptions = {}): Omit<SingerReport, 'name'> {
  const tagged = gate(frames.filter(frame => frame.time <= until))
  const voicedSeconds = tagged.filter(frame => frame.voiced).length * FRAME_SECONDS
  const activeSeconds = tagged.filter(frame => frame.active).length * FRAME_SECONDS
  const notes = notesOf(tagged)
  // Silence earns nothing; a held-note singer earns from 35 up, a perfectly tuned one 100.
  const pitch = notes.length ? Math.round(35 + 65 * pitchQuality(notes)) : 0

  const lines = windows.length ? lineStats(tagged, windows, until) : []
  const hit = lines.filter(line => line.coverage >= LINE_HIT_COVERAGE)
  let lyrics: number
  let timing: number | undefined
  if (lines.length) {
    lyrics = Math.round(100 * lines.reduce((sum, line) => sum + Math.min(1, line.coverage / LINE_FULL_COVERAGE), 0) / lines.length)
    timing = hit.length ? Math.round(100 * hit.reduce((sum, line) => sum + onsetQuality(line.onset ?? Infinity), 0) / hit.length) : 0
  } else {
    // No timed lyrics: all that can be judged is how much of the song was sung.
    const length = Math.max(until === Infinity ? (tagged.at(-1)?.time ?? 0) : until, FRAME_SECONDS)
    lyrics = Math.round(100 * Math.min(1, activeSeconds / length / 0.5))
  }

  // How well it was sung counts in proportion to how much of the song was sung:
  // half the lines sung flawlessly is not a flawless performance.
  const participation = lyrics / 100
  const craft = timing === undefined ? pitch * 0.5 : pitch * 0.3 + timing * 0.2
  const score = activeSeconds === 0 ? 0 : Math.round(lyrics * 0.5 + craft * (0.5 + 0.5 * participation))
  return { score, pitch, ...(timing === undefined ? {} : { timing }), lyrics, voicedSeconds: Math.round(voicedSeconds * 10) / 10, lines: { hit: hit.length, total: lines.length }, notes: notes.length }
}

/** Everyone's grade, and the one score the song is recorded with: their average. */
export function groupScore(reports: readonly Pick<SingerReport, 'score'>[]): number {
  return reports.length ? Math.round(reports.reduce((sum, report) => sum + report.score, 0) / reports.length) : 0
}
