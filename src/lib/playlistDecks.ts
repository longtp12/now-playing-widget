import type OBSWebSocket from 'obs-websocket-js';
import type { MediaStatus } from '../hooks/useObs';
import type { Cue, CueShow, CueTransition } from '../types/cue';
import { basename, crossfadeOverlapMs, samePath } from './cueSheet';

/**
 * Playlist shows on two decks: two OBS Media Sources take turns, so the next song is
 * always preloaded (muted, hidden, paused) on the idle deck. This file holds the pure
 * rules and the single-request OBS helpers; `usePlaylistDecks` drives them.
 */

export type DeckId = 'A' | 'B';

export function otherDeck(deck: DeckId): DeckId {
  return deck === 'A' ? 'B' : 'A';
}

export const OBS_PLAYING = 'OBS_MEDIA_STATE_PLAYING';
export const OBS_PAUSED = 'OBS_MEDIA_STATE_PAUSED';
export const OBS_ENDED = 'OBS_MEDIA_STATE_ENDED';

/** The Color Correction filter each deck gets, whose opacity hides the idle deck and crossfades the picture. */
export const FADE_FILTER_NAME = 'Now Playing deck fade';
export const FADE_FILTER_KIND = 'color_filter_v2';

/** Media Source settings a deck needs (see `deckSetupProblems`). */
export const DECK_SETTINGS = {
  // Otherwise a deck shown again restarts its song from the top.
  restart_on_activate: false,
  // Otherwise a finished deck keeps its last frame on screen.
  clear_on_media_end: true,
  // Otherwise a hidden deck drops its preloaded file.
  close_when_inactive: false,
  looping: false,
} as const;

/** Both deck names, with B empty when the show has one deck. */
export function deckNames(show: CueShow | null): Record<DeckId, string> {
  const a = show?.sourceName ?? '';
  const b = show?.sourceNameB ?? '';
  return { A: a, B: b && b !== a ? b : '' };
}

/** What actually happens after `cue`: a crossfade needs both decks, so with one it's a cold start. */
export function effectiveTransition(cue: Cue | undefined, twoDecks: boolean): CueTransition {
  const t = cue?.next ?? { type: 'cold', ms: 0 };
  return t.type === 'crossfade' && !twoDecks ? { type: 'cold', ms: 0 } : t;
}

/** Crossfade length between `cue` and the song after it, as the timeline counts it. */
export function fadeLengthMs(cues: Cue[], index: number): number {
  return crossfadeOverlapMs(cues[index], cues[index + 1]);
}

/**
 * Gains at `t` (0 → 1) of a crossfade. Audio follows an equal-power curve, so the blend
 * doesn't dip in the middle; the picture fades linearly.
 */
export function fadeGains(t: number): { outVolume: number; inVolume: number; outOpacity: number; inOpacity: number } {
  const x = Math.min(Math.max(t, 0), 1);
  return {
    outVolume: Math.cos((x * Math.PI) / 2),
    inVolume: Math.sin((x * Math.PI) / 2),
    outOpacity: 1 - x,
    inOpacity: x,
  };
}

/** The live deck record: which deck is on air and which song it holds. Written only by the driver. */
export interface LiveDeck {
  deck: DeckId;
  index: number;
  at: number;
}

export function toLiveDeck(value: unknown): LiveDeck | null {
  if (typeof value !== 'object' || value === null) return null;
  const v = value as Record<string, unknown>;
  if ((v.deck !== 'A' && v.deck !== 'B') || typeof v.index !== 'number' || typeof v.at !== 'number') return null;
  return { deck: v.deck, index: v.index, at: v.at };
}

/**
 * Who drives the decks. One panel at a time preloads, transitions and fades; `fade`
 * keeps each deck's normal volume while a crossfade runs, so a panel taking over after a
 * crash mid-fade can put the volumes back.
 */
export interface FaderLock {
  owner: string;
  until: number;
  fade: Record<DeckId, number> | null;
}

export function toFaderLock(value: unknown): FaderLock | null {
  if (typeof value !== 'object' || value === null) return null;
  const v = value as Record<string, unknown>;
  if (typeof v.owner !== 'string' || typeof v.until !== 'number') return null;
  const f = v.fade as Record<string, unknown> | null | undefined;
  const fade = f && typeof f.A === 'number' && typeof f.B === 'number' ? { A: f.A, B: f.B } : null;
  return { owner: v.owner, until: v.until, fade };
}

/**
 * A playlist's status on its virtual timeline, from the live deck: the files laid out by
 * `withPlaylistTimes`, the loaded one (`index`) at its `startMs`. The cursor stops short
 * of the next song's start, so the overlays never run ahead of the deck switch; a file
 * that played to its end reads as paused there.
 */
export function deckMediaStatus(
  cues: Cue[],
  index: number,
  res: { mediaState: string; mediaCursor: number | null },
  totalMs: number,
  at: number,
): MediaStatus {
  const cue = cues[index];
  if (!cue?.file) return { state: 'stopped', cursorMs: 0, durationMs: totalMs, at };
  const nextStart = cues[index + 1]?.startMs ?? Infinity;
  const limitMs = Math.max(cue.startMs, Math.min(cue.startMs + cue.file.durationMs, nextStart) - 1);
  if (res.mediaState === OBS_ENDED) {
    return { state: 'paused', cursorMs: limitMs, durationMs: totalMs, at, limitMs, ended: true };
  }
  const state = res.mediaState === OBS_PLAYING ? 'playing' : res.mediaState === OBS_PAUSED ? 'paused' : 'stopped';
  if (state === 'stopped') return { state, cursorMs: 0, durationMs: totalMs, at };
  return {
    state,
    cursorMs: Math.min(cue.startMs + Math.max(0, res.mediaCursor ?? 0), limitMs),
    durationMs: totalMs,
    at,
    limitMs,
  };
}

// ── One-request OBS helpers ──────────────────────────────────────────────────

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A newly loaded file that hasn't started by then gets a restart. */
const LOAD_KICK_MS = 600;
const LOAD_TIMEOUT_MS = 3_000;
/** How long to watch a cursor to see a deck really plays. */
const PLAY_CHECK_MS = 400;

export async function mediaState(obs: OBSWebSocket, inputName: string): Promise<{ mediaState: string; mediaCursor: number | null; mediaDuration: number | null }> {
  return obs.call('GetMediaInputStatus', { inputName });
}

export async function mediaAction(obs: OBSWebSocket, inputName: string, action: 'play' | 'pause' | 'stop' | 'restart') {
  const names = {
    play: 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_PLAY',
    pause: 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_PAUSE',
    stop: 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_STOP',
    restart: 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_RESTART',
  } as const;
  await obs.call('TriggerMediaInputAction', { inputName, mediaAction: names[action] });
}

export async function setMuted(obs: OBSWebSocket, inputName: string, muted: boolean) {
  await obs.call('SetInputMute', { inputName, inputMuted: muted });
}

export async function getVolume(obs: OBSWebSocket, inputName: string): Promise<number> {
  const { inputVolumeMul } = await obs.call('GetInputVolume', { inputName });
  return inputVolumeMul;
}

export async function setVolume(obs: OBSWebSocket, inputName: string, mul: number) {
  await obs.call('SetInputVolume', { inputName, inputVolumeMul: Math.max(0, mul) });
}

/** Sets a deck's picture opacity through its fade filter. A deck without the filter just stays visible. */
export async function setOpacity(obs: OBSWebSocket, inputName: string, opacity: number) {
  try {
    await obs.call('SetSourceFilterSettings', {
      sourceName: inputName,
      filterName: FADE_FILTER_NAME,
      filterSettings: { opacity: Math.min(Math.max(opacity, 0), 1) },
    });
  } catch {
    // No fade filter: the deck setup check in the panel says so.
  }
}

/** One crossfade step: both volumes and opacities in a single batch, so they move together. */
export async function applyFadeStep(
  obs: OBSWebSocket,
  out: { name: string; base: number },
  into: { name: string; base: number },
  t: number,
) {
  const g = fadeGains(t);
  await obs.callBatch(
    [
      { requestType: 'SetInputVolume', requestData: { inputName: out.name, inputVolumeMul: out.base * g.outVolume } },
      { requestType: 'SetInputVolume', requestData: { inputName: into.name, inputVolumeMul: into.base * g.inVolume } },
      {
        requestType: 'SetSourceFilterSettings',
        requestData: { sourceName: out.name, filterName: FADE_FILTER_NAME, filterSettings: { opacity: g.outOpacity } },
      },
      {
        requestType: 'SetSourceFilterSettings',
        requestData: { sourceName: into.name, filterName: FADE_FILTER_NAME, filterSettings: { opacity: g.inOpacity } },
      },
    ],
    { haltOnFailure: false },
  );
}

/** The file a deck has loaded, or null. */
export async function loadedFile(obs: OBSWebSocket, inputName: string): Promise<string | null> {
  const { inputSettings } = await obs.call('GetInputSettings', { inputName });
  const file = inputSettings.local_file;
  return typeof file === 'string' && file ? file : null;
}

/**
 * Puts `path` in a deck and waits until OBS has it open (playing or paused). OBS doesn't
 * reload a file whose settings didn't change, so the same file is restarted instead.
 */
export async function loadDeckFile(obs: OBSWebSocket, inputName: string, path: string) {
  const current = await loadedFile(obs, inputName);
  const same = current !== null && samePath(current, path);
  if (same) await mediaAction(obs, inputName, 'restart');
  else await obs.call('SetInputSettings', { inputName, inputSettings: { is_local_file: true, local_file: path } });
  const started = Date.now();
  let kicked = same;
  for (;;) {
    await sleep(100);
    const { mediaState: state } = await mediaState(obs, inputName);
    if (state === OBS_PLAYING || state === OBS_PAUSED) return;
    // A source set not to start on its own (or still on the old file's end) needs a nudge.
    if (!kicked && Date.now() - started > LOAD_KICK_MS) {
      kicked = true;
      await mediaAction(obs, inputName, 'restart');
    }
    if (Date.now() - started > LOAD_TIMEOUT_MS) {
      throw new Error(`OBS couldn't open ${basename(path)}. Check that the file is at ${path}`);
    }
  }
}

/**
 * Whether OBS is really playing a deck: its cursor moves. The reported state alone can't
 * tell: a Media Source that isn't in a showing scene reports PLAYING but plays nothing.
 */
export async function cursorAdvances(obs: OBSWebSocket, inputName: string): Promise<boolean> {
  const before = await mediaState(obs, inputName);
  await sleep(PLAY_CHECK_MS);
  const after = await mediaState(obs, inputName);
  return after.mediaState === OBS_PLAYING && (after.mediaCursor ?? 0) > (before.mediaCursor ?? 0);
}

/** Retries Play once, then explains why a deck that should be playing isn't. */
export async function ensurePlaying(obs: OBSWebSocket, inputName: string, path: string) {
  if (await cursorAdvances(obs, inputName)) return;
  await mediaAction(obs, inputName, 'play');
  if (await cursorAdvances(obs, inputName)) return;
  const { videoShowing } = await obs.call('GetSourceActive', { sourceName: inputName });
  const name = basename(path);
  throw new Error(
    videoShowing
      ? `OBS loaded ${name} but isn't playing it. Check that the file is at ${path} and opens in OBS.`
      : `OBS loaded ${name} but won't play it: "${inputName}" isn't in the Program or Preview scene, and OBS doesn't ` +
          'play a hidden Media Source. Add it to the live scene.',
  );
}

// ── Deck setup check ─────────────────────────────────────────────────────────

export interface DeckCheck {
  deck: DeckId;
  name: string;
  /** What's wrong, in words; empty when the deck is ready. */
  problems: string[];
}

/** Checks a deck's Media Source settings and its fade filter. */
export async function checkDeck(obs: OBSWebSocket, deck: DeckId, name: string): Promise<DeckCheck> {
  const problems: string[] = [];
  const { inputSettings } = await obs.call('GetInputSettings', { inputName: name });
  if (inputSettings.restart_on_activate !== false) problems.push('"Restart playback when source becomes active" is on');
  if (inputSettings.clear_on_media_end === false) problems.push('"Show nothing when playback ends" is off');
  if (inputSettings.close_when_inactive === true) problems.push('"Close file when inactive" is on');
  if (inputSettings.looping === true) problems.push('"Loop" is on');
  const { filters } = await obs.call('GetSourceFilterList', { sourceName: name });
  if (!filters.some((f) => f.filterName === FADE_FILTER_NAME)) problems.push('No fade filter yet');
  return { deck, name, problems };
}

/** Applies `DECK_SETTINGS` and adds the fade filter, so a deck is ready to take turns. */
export async function fixDeck(obs: OBSWebSocket, name: string) {
  await obs.call('SetInputSettings', { inputName: name, inputSettings: { ...DECK_SETTINGS } });
  const { filters } = await obs.call('GetSourceFilterList', { sourceName: name });
  if (!filters.some((f) => f.filterName === FADE_FILTER_NAME)) {
    await obs.call('CreateSourceFilter', {
      sourceName: name,
      filterName: FADE_FILTER_NAME,
      filterKind: FADE_FILTER_KIND,
      filterSettings: { opacity: 1 },
    });
  }
}
