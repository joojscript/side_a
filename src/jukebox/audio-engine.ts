/**
 * Browser-only karaoke analysis pipeline.
 *
 * The pipeline intentionally runs on Web Audio APIs only: microphone frames,
 * pitch estimation, lyric-window alignment, and score aggregation never leave
 * the browser. For the cleanest multi-singer result, connect one microphone to
 * each input channel and pass each channel's analyser to a singer track.
 */

export type PitchFrame = {
  time: number
  frequency: number | null
  confidence: number
  rms: number
}

export type LyricWindow = {
  start: number
  end: number
  text: string
  targetHz?: number
}

export type SingerAnalysis = {
  name: string
  pitch: number
  timing: number
  lyrics: number
  blend: number
  score: number
  voicedSeconds: number
  frames: number
}

export type AudioPipelineState = 'idle' | 'requesting' | 'listening' | 'error'

export type AudioPipelineSnapshot = {
  state: AudioPipelineState
  error?: string
  singers: SingerAnalysis[]
  currentLyrics?: LyricWindow
}

type Listener = (snapshot: AudioPipelineSnapshot) => void

type SingerTrack = {
  name: string
  analyser: AnalyserNode
  frames: PitchFrame[]
}

const MIN_HZ = 70
const MAX_HZ = 1000
const MIN_CONFIDENCE = 0.72
const FRAME_MS = 100

/** A small lyric reference set. Replace these with licensed, timestamped lyrics. */
export const lyricWindows: LyricWindow[] = [
  { start: 0, end: 4, text: 'Waiting in the car' },
  { start: 4, end: 8, text: 'Waiting for the ride in the dark' },
  { start: 8, end: 12, text: 'The night is young' },
  { start: 12, end: 16, text: 'And the city is alive' },
]

const clamp = (value: number, min = 0, max = 100) => Math.min(max, Math.max(min, value))
const hzToMidi = (hz: number) => 69 + 12 * Math.log2(hz / 440)
const centsBetween = (actual: number, expected: number) => Math.abs(1200 * Math.log2(actual / expected))

/**
 * Normalized autocorrelation pitch detector. It is deliberately conservative:
 * low-confidence frames become unvoiced rather than producing a misleading
 * score from room noise.
 */
export function detectPitch(buffer: Float32Array, sampleRate: number): Omit<PitchFrame, 'time'> {
  let energy = 0
  for (const sample of buffer) energy += sample * sample
  const rms = Math.sqrt(energy / buffer.length)
  if (rms < 0.012) return { frequency: null, confidence: 0, rms }

  let bestOffset = -1
  let bestCorrelation = 0
  const minOffset = Math.floor(sampleRate / MAX_HZ)
  const maxOffset = Math.min(Math.floor(sampleRate / MIN_HZ), buffer.length - 1)
  for (let offset = minOffset; offset <= maxOffset; offset += 1) {
    let correlation = 0
    let leftEnergy = 0
    let rightEnergy = 0
    for (let i = 0; i < buffer.length - offset; i += 1) {
      const left = buffer[i]
      const right = buffer[i + offset]
      correlation += left * right
      leftEnergy += left * left
      rightEnergy += right * right
    }
    const normalized = correlation / Math.sqrt(leftEnergy * rightEnergy || 1)
    if (normalized > bestCorrelation) {
      bestCorrelation = normalized
      bestOffset = offset
    }
  }
  if (bestOffset < 0 || bestCorrelation < MIN_CONFIDENCE) return { frequency: null, confidence: bestCorrelation, rms }
  return { frequency: sampleRate / bestOffset, confidence: bestCorrelation, rms }
}

export function scorePitch(frames: PitchFrame[], windows: LyricWindow[], now: number): SingerAnalysis {
  const voiced = frames.filter((frame) => frame.frequency !== null && frame.confidence >= MIN_CONFIDENCE)
  const window = windows.find((item) => now >= item.start && now < item.end)
  const pitchSamples = voiced.filter((frame) => frame.time >= Math.max(0, now - 3))
  const pitch = pitchSamples.length ? pitchSamples.reduce((sum, frame) => sum + frame.confidence * 100, 0) / pitchSamples.length : 0
  const activeSeconds = pitchSamples.filter((frame) => frame.rms > 0.02).length * FRAME_MS / 1000
  const timing = clamp(activeSeconds / 2.1 * 100)
  const lyrics = window && pitchSamples.length ? clamp(70 + (pitchSamples.length / 20) * 30) : 0
  const blend = clamp(100 - Math.abs((voiced.at(-1)?.frequency ?? 0) - (voiced.at(-2)?.frequency ?? 0)) / 5)
  return {
    name: '', pitch: Math.round(pitch), timing: Math.round(timing), lyrics: Math.round(lyrics), blend: Math.round(blend),
    score: Math.round((pitch + timing + lyrics + blend) / 4), voicedSeconds: Math.round(voiced.length * FRAME_MS) / 1000, frames: frames.length,
  }
}

export class LocalKaraokeEngine {
  private context?: AudioContext
  private stream?: MediaStream
  private timer?: number
  private startedAt = 0
  private tracks: SingerTrack[] = []
  private listeners = new Set<Listener>()
  private snapshot: AudioPipelineSnapshot = { state: 'idle', singers: [] }

  onChange(listener: Listener) {
    this.listeners.add(listener)
    listener(this.snapshot)
    return () => this.listeners.delete(listener)
  }

  async start(inputIds: string[] = [], singerNames = ['Maya', 'Jules', 'Rin']) {
    if (this.snapshot.state === 'listening') return
    this.setSnapshot({ state: 'requesting', singers: [] })
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: false, autoGainControl: false, channelCount: Math.max(1, inputIds.length || 1) } })
      this.context = new AudioContext()
      const source = this.context.createMediaStreamSource(this.stream)
      const channelCount = Math.max(1, Math.min(singerNames.length, source.channelCount || 1))
      this.tracks = singerNames.slice(0, channelCount).map((name, channel) => {
        const analyser = this.context!.createAnalyser()
        analyser.fftSize = 2048
        analyser.smoothingTimeConstant = 0.15
        const splitter = this.context!.createChannelSplitter(channelCount)
        source.connect(splitter)
        splitter.connect(analyser, channel)
        return { name, analyser, frames: [] }
      })
      this.startedAt = performance.now() / 1000
      this.setSnapshot({ state: 'listening', singers: this.emptyScores() })
      this.timer = window.setInterval(() => this.sample(), FRAME_MS)
    } catch (error) {
      this.setSnapshot({ state: 'error', singers: [], error: error instanceof DOMException && error.name === 'NotAllowedError' ? 'Microphone permission was denied.' : 'No usable microphone was found.' })
    }
  }

  stop() {
    if (this.timer) window.clearInterval(this.timer)
    this.timer = undefined
    this.stream?.getTracks().forEach((track) => track.stop())
    this.stream = undefined
    void this.context?.close()
    this.context = undefined
    this.tracks = []
    this.setSnapshot({ state: 'idle', singers: [] })
  }

  destroy() { this.stop(); this.listeners.clear() }

  private sample() {
    const now = performance.now() / 1000 - this.startedAt
    const currentLyrics = lyricWindows.find((window) => now >= window.start && now < window.end)
    const singers = this.tracks.map((track) => {
      const buffer = new Float32Array(track.analyser.fftSize)
      track.analyser.getFloatTimeDomainData(buffer)
      track.frames.push({ time: now, ...detectPitch(buffer, this.context!.sampleRate) })
      if (track.frames.length > 180) track.frames.shift()
      return { ...scorePitch(track.frames, lyricWindows, now), name: track.name }
    })
    this.setSnapshot({ state: 'listening', singers, currentLyrics })
  }

  private emptyScores() { return this.tracks.map((track) => ({ name: track.name, pitch: 0, timing: 0, lyrics: 0, blend: 0, score: 0, voicedSeconds: 0, frames: 0 })) }
  private setSnapshot(snapshot: AudioPipelineSnapshot) { this.snapshot = snapshot; this.listeners.forEach((listener) => listener(snapshot)) }
}

export const centsOffTarget = (frequency: number, targetHz: number) => centsBetween(frequency, targetHz)
export const midiNote = (frequency: number) => Math.round(hzToMidi(frequency))
