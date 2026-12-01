import { fadeGains, type DeckId } from './playlistPlayer';

/**
 * The playlist player's audio graph: two channels (A and B) that take turns, like two
 * decks, mixed into one output. Everything is scheduled on the AudioContext clock, so
 * starts and crossfades land on the sample and keep time in a background tab.
 *
 *   song A ─ level ─ channel A gain ─┐
 *                                    ├─ limiter ─ speakers (OBS captures the browser app)
 *   song B ─ level ─ channel B gain ─┘
 *
 * A song's level is its own fader (`Cue.volume`) when it has one, else the master volume;
 * the master never scales a song with its own fader. The channel gain does the fades.
 */

export const SAMPLE_RATES = [44_100, 48_000] as const;
export type SampleRate = (typeof SAMPLE_RATES)[number];
export const DEFAULT_SAMPLE_RATE: SampleRate = 48_000;

/** Points in a crossfade's gain curve. */
const CURVE_POINTS = 65;
/** A level change glides over about this long (time constant), so it doesn't click. */
const LEVEL_GLIDE_SEC = 0.02;
/** A cut ramps the old song down this fast, so it doesn't click. */
const CUT_RAMP_SEC = 0.03;

function curve(kind: 'in' | 'out'): Float32Array {
  const points = new Float32Array(CURVE_POINTS);
  for (let i = 0; i < CURVE_POINTS; i++) {
    const g = fadeGains(i / (CURVE_POINTS - 1));
    points[i] = kind === 'in' ? g.inVolume : g.outVolume;
  }
  return points;
}
const FADE_IN = curve('in');
const FADE_OUT = curve('out');

/** One song playing (or scheduled to) on a channel. */
export interface Voice {
  buffer: AudioBuffer;
  source: AudioBufferSourceNode;
  /** The song's level, between the source and the channel. */
  level: GainNode;
  /** The song's own fader (0–1), or null when it follows the master volume. */
  own: number | null;
  /** Context time at which the file's position 0 is (or would be) playing. */
  zeroCtx: number;
  /** Context time the song starts sounding. */
  startCtx: number;
}

export class AudioEngine {
  readonly ctx: AudioContext;
  private master: number;
  private readonly channels: Record<DeckId, GainNode>;
  private readonly voices: Record<DeckId, Voice | null> = { A: null, B: null };

  constructor(sampleRate: SampleRate, volume: number) {
    this.ctx = new AudioContext({ sampleRate, latencyHint: 'playback' });
    const limiter = this.ctx.createDynamicsCompressor();
    // Close to a brick wall at -1 dBFS: it only acts when two songs overlap loud enough to clip.
    limiter.threshold.value = -1;
    limiter.knee.value = 0;
    limiter.ratio.value = 20;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.25;
    this.master = Math.max(0, volume);
    limiter.connect(this.ctx.destination);
    this.channels = { A: this.ctx.createGain(), B: this.ctx.createGain() };
    this.channels.A.connect(limiter);
    this.channels.B.connect(limiter);
  }

  get now(): number {
    return this.ctx.currentTime;
  }

  /** The rate the browser actually gave us (it can differ from the one asked for). */
  get sampleRate(): number {
    return this.ctx.sampleRate;
  }

  get running(): boolean {
    return this.ctx.state === 'running';
  }

  async resume() {
    if (this.ctx.state !== 'running') await this.ctx.resume();
  }

  /** Freezes the clock and everything scheduled on it, so pause and resume are exact, mid-fade too. */
  async suspend() {
    if (this.ctx.state === 'running') await this.ctx.suspend();
  }

  async decode(file: File): Promise<AudioBuffer> {
    return this.ctx.decodeAudioData(await file.arrayBuffer());
  }

  voice(ch: DeckId): Voice | null {
    return this.voices[ch];
  }

  /** Seconds into the file on `ch`, or null when it's idle. Negative while it waits to start. */
  position(ch: DeckId): number | null {
    const v = this.voices[ch];
    return v ? this.now - v.zeroCtx : null;
  }

  /**
   * Starts `buffer` from `offsetSec` on `ch` at context time `when` (now if it's past),
   * replacing whatever the channel had. `fadeSec` fades it in on the equal-power curve.
   * `onEnded` runs when the song plays to its end (not when it's stopped). `own` is the
   * song's own fader (0–1), or null to follow the master volume.
   */
  play(
    ch: DeckId,
    buffer: AudioBuffer,
    offsetSec: number,
    when: number,
    fadeSec = 0,
    onEnded?: () => void,
    own: number | null = null,
  ): Voice {
    this.stop(ch);
    const at = Math.max(when, this.now);
    const gain = this.channels[ch].gain;
    gain.cancelScheduledValues(0);
    if (fadeSec > 0) {
      gain.setValueAtTime(0, this.now);
      gain.setValueCurveAtTime(FADE_IN, at, fadeSec);
    } else {
      gain.setValueAtTime(1, this.now);
    }
    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    const level = this.ctx.createGain();
    level.gain.value = own ?? this.master;
    source.connect(level).connect(this.channels[ch]);
    const offset = Math.min(Math.max(0, offsetSec), Math.max(0, buffer.duration - 0.01));
    source.start(at, offset);
    const voice: Voice = { buffer, source, level, own, zeroCtx: at - offset, startCtx: at };
    source.onended = () => {
      if (this.voices[ch] !== voice) return;
      this.voices[ch] = null;
      onEnded?.();
    };
    this.voices[ch] = voice;
    return voice;
  }

  /** Fades `ch` out over `fadeSec` from context time `when`, then stops it. */
  fadeOut(ch: DeckId, when: number, fadeSec: number) {
    const v = this.voices[ch];
    if (!v) return;
    const at = Math.max(when, this.now);
    const gain = this.channels[ch].gain;
    gain.cancelScheduledValues(at);
    gain.setValueCurveAtTime(FADE_OUT, at, fadeSec);
    v.source.stop(at + fadeSec);
    // The fade's end is a stop, not the song ending: don't report it as ended.
    v.source.onended = () => {
      if (this.voices[ch] === v) this.voices[ch] = null;
    };
  }

  /** Stops `ch` now, with a few ms of ramp so it doesn't click. */
  stop(ch: DeckId) {
    const v = this.voices[ch];
    if (!v) return;
    this.voices[ch] = null;
    v.source.onended = null;
    const gain = this.channels[ch].gain;
    const now = this.now;
    gain.cancelScheduledValues(now);
    gain.setValueAtTime(gain.value, now);
    gain.linearRampToValueAtTime(0, now + CUT_RAMP_SEC);
    try {
      v.source.stop(now + CUT_RAMP_SEC);
    } catch {
      // Never started: nothing to stop.
    }
  }

  stopAll() {
    this.stop('A');
    this.stop('B');
  }

  private glide(v: Voice) {
    const gain = v.level.gain;
    gain.cancelScheduledValues(this.now);
    gain.setTargetAtTime(v.own ?? this.master, this.now, LEVEL_GLIDE_SEC);
  }

  /** Gives the song on `ch` (playing or scheduled) its own fader, or null to follow the master. */
  setOwnVolume(ch: DeckId, own: number | null) {
    const v = this.voices[ch];
    if (!v) return;
    const next = own === null ? null : Math.max(0, own);
    if (next === v.own) return;
    v.own = next;
    this.glide(v);
  }

  /** The master volume: moves every song that has no fader of its own. */
  setVolume(volume: number) {
    this.master = Math.max(0, volume);
    for (const v of [this.voices.A, this.voices.B]) if (v && v.own === null) this.glide(v);
  }

  async close() {
    this.stopAll();
    await this.ctx.close().catch(() => {});
  }
}
