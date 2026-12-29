/**
 * Browser-only microphone pipeline for karaoke grading.
 *
 * Pitch detection and grading run entirely in the browser: nothing a singer
 * says or sings leaves the machine. Each singer is a channel of some input
 * device, so one microphone each (USB mics, or the channels of a multi-channel
 * interface) are graded separately; singers sharing one microphone share its
 * grade.
 */
import { analyzeSinging, FRAME_SECONDS, type LyricWindow, type PitchFrame, type SingerReport } from './scoring'

export type { LyricWindow, PitchFrame, SingerReport }

const MIN_HZ = 70
const MAX_HZ = 1000
const MIN_CONFIDENCE = 0.72
const MIN_VOICE_RMS = 0.012
/** Pitch is tracked at roughly 22 kHz: plenty for a voice, a quarter of the work. */
const ANALYSIS_RATE = 22050

/**
 * Normalized autocorrelation pitch detector. It is deliberately conservative:
 * low-confidence frames become unvoiced rather than producing a misleading
 * grade from room noise. Octave slips are avoided by preferring the shortest
 * period that is nearly as strong as the strongest, and the period is refined
 * between samples, because one sample is worth 10-35 cents at singing pitches.
 */
export function detectPitch(buffer: Float32Array, sampleRate: number): Omit<PitchFrame, 'time'> {
  const step = Math.max(1, Math.round(sampleRate / ANALYSIS_RATE))
  const rate = sampleRate / step
  const length = Math.floor(buffer.length / step)
  const samples = new Float32Array(length)
  let mean = 0
  for (let i = 0; i < length; i += 1) {
    let sum = 0
    for (let j = 0; j < step; j += 1) sum += buffer[i * step + j]
    samples[i] = sum / step
    mean += samples[i]
  }
  mean /= length
  let energy = 0
  for (let i = 0; i < length; i += 1) {
    samples[i] -= mean
    energy += samples[i] * samples[i]
  }
  const rms = Math.sqrt(energy / length)
  if (rms < MIN_VOICE_RMS) return { frequency: null, confidence: 0, rms }

  const minLag = Math.max(2, Math.floor(rate / MAX_HZ))
  const maxLag = Math.min(Math.floor(rate / MIN_HZ), length - 2)
  const correlation = new Float32Array(maxLag + 2)
  let best = 0
  for (let lag = minLag - 1; lag <= maxLag + 1; lag += 1) {
    let cross = 0
    let left = 0
    let right = 0
    for (let i = 0; i < length - lag; i += 1) {
      const a = samples[i]
      const b = samples[i + lag]
      cross += a * b
      left += a * a
      right += b * b
    }
    correlation[lag] = cross / Math.sqrt(left * right || 1)
    if (lag >= minLag && lag <= maxLag && correlation[lag] > best) best = correlation[lag]
  }
  if (best < MIN_CONFIDENCE) return { frequency: null, confidence: best, rms }

  let chosen = -1
  for (let lag = minLag; lag <= maxLag; lag += 1) {
    const isPeak = correlation[lag] > correlation[lag - 1] && correlation[lag] >= correlation[lag + 1]
    if (isPeak && correlation[lag] >= best * 0.9 && correlation[lag] >= MIN_CONFIDENCE) { chosen = lag; break }
  }
  if (chosen < 0) return { frequency: null, confidence: best, rms }

  const [before, peak, after] = [correlation[chosen - 1], correlation[chosen], correlation[chosen + 1]]
  const curvature = before - 2 * peak + after
  const shift = curvature < 0 ? clampShift(0.5 * (before - after) / curvature) : 0
  return { frequency: rate / (chosen + shift), confidence: peak, rms }
}

const clampShift = (value: number) => Math.max(-0.5, Math.min(0.5, value))

/** One person singing: a channel of an input device. */
export type SingerSetup = {
  name: string
  /** Part of the microphone's name. Without it, the default input. */
  deviceLabel?: string
  /** 0-based channel of that input; 0 by default. */
  channel?: number
}

export type AudioInput = {
  id: string
  label: string
  groupId: string
  channelCount: number
}

export type AudioPipelineState = 'idle' | 'requesting' | 'listening' | 'error'

/** Something that did not work as asked (a microphone not found) while the rest carried on. */
export type AudioWarning = { kind: 'no-device' | 'no-channel'; singer: string; detail: string }

export type AudioPipelineSnapshot = {
  state: AudioPipelineState
  /** `denied`: the person refused microphone access; `none`: no usable microphone. */
  error?: 'denied' | 'none'
  warnings: AudioWarning[]
  singers: SingerReport[]
  elapsed: number
  /** What each singer is listening through, for display. */
  inputLabels: string[]
}

export type EngineOptions = {
  singers: SingerSetup[]
  /** The lyric lines to grade against; empty grades overall participation only. */
  windows: LyricWindow[]
  /** Where the song is, in seconds. Samples are only taken while it advances. */
  clock: () => number
  /** How late the microphone hears the song compared with the clock, in seconds. */
  latencySeconds?: number
}

type Listener = (snapshot: AudioPipelineSnapshot) => void
type SingerTrack = { name: string; label: string; analyser: AnalyserNode; frames: PitchFrame[] }

const idle = (): AudioPipelineSnapshot => ({ state: 'idle', warnings: [], singers: [], elapsed: 0, inputLabels: [] })
const REPORT_EVERY_MS = 500

export class LocalKaraokeEngine {
  private context?: AudioContext
  private streams: MediaStream[] = []
  private timer?: number
  private tracks: SingerTrack[] = []
  private options?: EngineOptions
  private lastTime = -1
  private lastReport = 0
  private listeners = new Set<Listener>()
  private snapshot: AudioPipelineSnapshot = idle()
  /** Bumps on every start/stop, so a start that is still waiting for permission can tell it was cancelled. */
  private run = 0

  static async listInputs(): Promise<AudioInput[]> {
    if (!navigator.mediaDevices?.enumerateDevices) return []
    const devices = await navigator.mediaDevices.enumerateDevices()
    return devices.filter(device => device.kind === 'audioinput').map((device, index) => ({
      id: device.deviceId || `input-${index + 1}`,
      label: device.label || `Microphone ${index + 1}`,
      groupId: device.groupId,
      channelCount: 1,
    }))
  }

  onChange(listener: Listener) {
    this.listeners.add(listener)
    listener(this.snapshot)
    return () => this.listeners.delete(listener)
  }

  get listening() { return this.snapshot.state === 'listening' }

  async start(options: EngineOptions) {
    if (this.snapshot.state === 'listening' || this.snapshot.state === 'requesting') this.stop()
    const run = ++this.run
    this.options = options
    this.setSnapshot({ ...idle(), state: 'requesting' })
    try {
      const warnings: AudioWarning[] = []
      const devices = await this.resolveDevices(options.singers, warnings)
      if (run !== this.run) return
      const context = new AudioContext()
      this.context = context
      const tracks: SingerTrack[] = []
      for (const group of devices) {
        const channels = Math.max(...group.singers.map(singer => (singer.channel ?? 0) + 1))
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            ...(group.deviceId ? { deviceId: { exact: group.deviceId } } : {}),
            // Echo cancellation folds a multi-channel input into one channel.
            echoCancellation: channels === 1,
            noiseSuppression: false,
            autoGainControl: false,
            channelCount: { ideal: channels },
          },
        })
        if (run !== this.run) { stream.getTracks().forEach(track => track.stop()); return }
        this.streams.push(stream)
        const source = context.createMediaStreamSource(stream)
        const available = stream.getAudioTracks()[0]?.getSettings().channelCount ?? 1
        const splitter = context.createChannelSplitter(Math.max(2, channels))
        source.connect(splitter)
        for (const singer of group.singers) {
          const channel = singer.channel ?? 0
          if (channel >= available) warnings.push({ kind: 'no-channel', singer: singer.name, detail: `${group.label} · ${available}` })
          const analyser = context.createAnalyser()
          analyser.fftSize = 2048
          analyser.smoothingTimeConstant = 0
          splitter.connect(analyser, Math.min(channel, available - 1))
          tracks.push({ name: singer.name, label: group.label, analyser, frames: [] })
        }
      }
      if (!tracks.length) throw new Error('none')
      this.tracks = tracks
      this.lastTime = -1
      this.lastReport = 0
      this.setSnapshot({ state: 'listening', warnings, singers: this.reports(0), elapsed: 0, inputLabels: tracks.map(track => track.label) })
      this.timer = window.setInterval(() => this.sample(), FRAME_SECONDS * 1000)
    } catch (error) {
      if (run !== this.run) return
      this.release()
      const denied = error instanceof DOMException && error.name === 'NotAllowedError'
      this.setSnapshot({ ...idle(), state: 'error', error: denied ? 'denied' : 'none' })
    }
  }

  /** Matches each singer to an input device. Opening the default input first is what makes the browser reveal device names. */
  private async resolveDevices(singers: SingerSetup[], warnings: AudioWarning[]) {
    const named = singers.some(singer => singer.deviceLabel)
    let inputs: MediaDeviceInfo[] = []
    if (named) {
      const probe = await navigator.mediaDevices.getUserMedia({ audio: true })
      probe.getTracks().forEach(track => track.stop())
      inputs = (await navigator.mediaDevices.enumerateDevices()).filter(device => device.kind === 'audioinput')
    }
    const groups = new Map<string, { deviceId?: string; label: string; singers: SingerSetup[] }>()
    for (const singer of singers) {
      let deviceId: string | undefined
      let label = 'Default microphone'
      if (singer.deviceLabel) {
        const wanted = singer.deviceLabel.toLowerCase()
        const match = inputs.find(device => device.label.toLowerCase().includes(wanted))
        if (!match) { warnings.push({ kind: 'no-device', singer: singer.name, detail: singer.deviceLabel }); continue }
        deviceId = match.deviceId
        label = match.label
      }
      const key = deviceId ?? 'default'
      const group = groups.get(key) ?? { deviceId, label, singers: [] }
      group.singers.push(singer)
      groups.set(key, group)
    }
    return [...groups.values()]
  }

  /** Replaces the lyric lines being graded against, for example once they have finished loading. */
  setWindows(windows: LyricWindow[]) { if (this.options) this.options = { ...this.options, windows } }

  /** The grades so far (or, after the song, the final ones). */
  reports(until?: number): SingerReport[] {
    const windows = this.options?.windows ?? []
    return this.tracks.map(track => ({ name: track.name, ...analyzeSinging(track.frames, windows, until === undefined ? {} : { until }) }))
  }

  /** Stops listening and returns each singer's final grade for the song so far. */
  finish(): SingerReport[] {
    const finalReports = this.reports()
    this.stop()
    return finalReports
  }

  stop() {
    this.run += 1
    if (this.timer) window.clearInterval(this.timer)
    this.timer = undefined
    this.release()
    this.tracks = []
    this.setSnapshot(idle())
  }

  destroy() { this.stop(); this.listeners.clear() }

  private release() {
    this.streams.forEach(stream => stream.getTracks().forEach(track => track.stop()))
    this.streams = []
    void this.context?.close()
    this.context = undefined
  }

  private sample() {
    const options = this.options
    if (!options || !this.context) return
    const now = options.clock()
    // While the song is paused (or buffering) nothing is being sung along to.
    if (now <= this.lastTime) { if (now < this.lastTime) this.lastTime = now; return }
    this.lastTime = now
    const time = Math.max(0, now - (options.latencySeconds ?? 0))
    for (const track of this.tracks) {
      const buffer = new Float32Array(track.analyser.fftSize)
      track.analyser.getFloatTimeDomainData(buffer)
      track.frames.push({ time, ...detectPitch(buffer, this.context.sampleRate) })
    }
    if (performance.now() - this.lastReport >= REPORT_EVERY_MS) {
      this.lastReport = performance.now()
      this.setSnapshot({ ...this.snapshot, state: 'listening', singers: this.reports(now), elapsed: now })
    }
  }

  private setSnapshot(snapshot: AudioPipelineSnapshot) { this.snapshot = snapshot; this.listeners.forEach(listener => listener(snapshot)) }
}
