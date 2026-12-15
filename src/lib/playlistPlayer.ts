import type { MediaStatus } from '../hooks/useObs';
import type { Cue, CueTransition } from '../types/cue';
import { crossfadeOverlapMs, cueIndexForPath, isBreakCue, playlistDurationMs } from './cueSheet';

/**
 * Playlist shows played in the control panel's browser tab. This file holds the pure
 * rules and the state record every page reads; `audioEngine` makes the sound and
 * `usePlaylistPlayer` drives it.
 */

/** The engine's two channels. Songs take turns on them, so one can fade out while the next fades in. */
export type DeckId = 'A' | 'B';

export function otherDeck(deck: DeckId): DeckId {
  return deck === 'A' ? 'B' : 'A';
}

/** How `cue` leads into the next song. A missing setting is a cold start. */
export function effectiveTransition(cue: Cue | undefined): CueTransition {
  return cue?.next ?? { type: 'cold', ms: 0 };
}

/** Crossfade length between `cue` and the song after it, as the timeline counts it. */
export function fadeLengthMs(cues: Cue[], index: number): number {
  return crossfadeOverlapMs(cues[index], cues[index + 1]);
}

/** Gains at `t` (0 → 1) of a crossfade, on an equal-power curve so the blend doesn't dip in the middle. */
export function fadeGains(t: number): { outVolume: number; inVolume: number } {
  const x = Math.min(Math.max(t, 0), 1);
  return { outVolume: Math.cos((x * Math.PI) / 2), inVolume: Math.sin((x * Math.PI) / 2) };
}

/**
 * A song waiting to start: counting down a gap, or held for Play (a break). `leadIn` marks
 * a countdown that Play started after a break (a Hold with a lead-in), not a gap.
 */
export type PlaylistWait =
  | { kind: 'gap'; until: number; nextIndex: number; leadIn?: boolean }
  | { kind: 'hold'; nextIndex: number };

/**
 * Which control panel plays the audio. Only a panel whose audio is armed (Play audio
 * here) claims it; the others send their commands to the holder.
 */
export interface FaderLock {
  owner: string;
  until: number;
}

export function toFaderLock(value: unknown): FaderLock | null {
  if (typeof value !== 'object' || value === null) return null;
  const v = value as Record<string, unknown>;
  if (typeof v.owner !== 'string' || typeof v.until !== 'number') return null;
  return { owner: v.owner, until: v.until };
}

/**
 * What the playing panel is doing, published to every page (overlays included): the song
 * (`index`, re-found by `path` after a reorder) and the position in its file at local
 * time `at`. Overlays run on the same computer, so `at` needs no clock correction.
 */
export interface PlayerState {
  state: 'playing' | 'paused' | 'stopped';
  index: number;
  path: string;
  offsetMs: number;
  at: number;
  /** The song played to its end and the next one hasn't started (a gap, a break, or the last song). */
  ended: boolean;
  wait: PlaylistWait | null;
}

export const STOPPED: PlayerState = { state: 'stopped', index: -1, path: '', offsetMs: 0, at: 0, ended: false, wait: null };

function toWait(value: unknown): PlaylistWait | null {
  if (typeof value !== 'object' || value === null) return null;
  const v = value as Record<string, unknown>;
  if (typeof v.nextIndex !== 'number') return null;
  if (v.kind === 'hold') return { kind: 'hold', nextIndex: v.nextIndex };
  if (v.kind === 'gap' && typeof v.until === 'number') {
    return v.leadIn === true
      ? { kind: 'gap', until: v.until, nextIndex: v.nextIndex, leadIn: true }
      : { kind: 'gap', until: v.until, nextIndex: v.nextIndex };
  }
  return null;
}

export function toPlayerState(value: unknown): PlayerState | null {
  if (typeof value !== 'object' || value === null) return null;
  const v = value as Record<string, unknown>;
  if (v.state !== 'playing' && v.state !== 'paused' && v.state !== 'stopped') return null;
  if (typeof v.index !== 'number' || typeof v.offsetMs !== 'number' || typeof v.at !== 'number') return null;
  return {
    state: v.state,
    index: v.index,
    path: typeof v.path === 'string' ? v.path : '',
    offsetMs: v.offsetMs,
    at: v.at,
    ended: v.ended === true,
    wait: toWait(v.wait),
  };
}

/** The song `state` points at in `cues`, or -1. */
export function playerCueIndex(cues: ReadonlyArray<Cue>, state: PlayerState | null): number {
  if (!state || state.state === 'stopped') return -1;
  return state.path ? cueIndexForPath(cues, state.path, state.index) : state.index < cues.length ? state.index : -1;
}

/**
 * Where the songs from `index` on stop running into each other: crossfades and cold starts
 * continue the timeline without a break; a gap, a hold or a blank with no file ends it.
 */
function runEndMs(cues: Cue[], index: number): number {
  let i = index;
  while (
    i + 1 < cues.length &&
    !isBreakCue(cues[i + 1]) &&
    cues[i].next?.type !== 'gap' &&
    cues[i].next?.type !== 'hold'
  )
    i++;
  return cues[i].startMs + (cues[i].file?.durationMs ?? 0);
}

/**
 * The player's status on the playlist's virtual timeline (`withPlaylistTimes`), in the
 * shape the overlays already use. Through crossfades and cold starts the cursor runs on
 * by itself, because the next song's start time is exactly where the engine starts it;
 * it stops at a gap or a break, so the overlays never run ahead of the music.
 */
export function playerMediaStatus(cues: Cue[], state: PlayerState | null, now = Date.now()): MediaStatus {
  const totalMs = playlistDurationMs(cues);
  const index = playerCueIndex(cues, state);
  const cue = cues[index];
  // In a blank with no file: nothing plays. A timed one runs the cursor through its silence
  // (`wait.until` is when it ends); one that waits for Play holds the cursor at its start.
  if (state && isBreakCue(cue)) {
    const lengthMs = cue.breakMs ?? 0;
    const endMs = cue.startMs + lengthMs;
    const limitMs = Math.max(cue.startMs, endMs - 1);
    if (state.wait?.kind === 'gap' && lengthMs > 0) {
      const cursorMs = Math.min(Math.max(cue.startMs, endMs - Math.max(0, state.wait.until - now)), limitMs);
      return { state: 'playing', cursorMs, durationMs: totalMs, at: now, limitMs };
    }
    return { state: 'paused', cursorMs: cue.startMs, durationMs: totalMs, at: now, limitMs: cue.startMs };
  }
  if (!state || !cue?.file) return { state: 'stopped', cursorMs: 0, durationMs: totalMs, at: now };
  const nextStart = cues[index + 1]?.startMs ?? Infinity;
  const songLimit = Math.max(cue.startMs, Math.min(cue.startMs + cue.file.durationMs, nextStart) - 1);
  if (state.ended) {
    return { state: 'paused', cursorMs: songLimit, durationMs: totalMs, at: now, limitMs: songLimit, ended: true };
  }
  const limitMs = Math.max(cue.startMs, runEndMs(cues, index) - 1);
  return {
    state: state.state === 'playing' ? 'playing' : 'paused',
    cursorMs: Math.min(cue.startMs + Math.max(0, state.offsetMs), limitMs),
    durationMs: totalMs,
    at: state.at,
    limitMs,
  };
}
