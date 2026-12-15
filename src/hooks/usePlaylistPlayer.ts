import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type OBSWebSocket from 'obs-websocket-js';
import type { OBSRequestTypes } from 'obs-websocket-js';
import {
  cueIndexForPath,
  isBreakCue,
  isPlaylistShow,
  playlistPosition,
  samePath,
  withPlaylistTimes,
} from '../lib/cueSheet';
import { AudioEngine, DEFAULT_SAMPLE_RATE, SAMPLE_RATES, type SampleRate } from '../lib/audioEngine';
import { findInFolder, readFromFolder, type FolderIndex } from '../lib/musicFolder';
import { setPersistentData } from '../lib/obsPersistentData';
import {
  STOPPED,
  effectiveTransition,
  fadeLengthMs,
  otherDeck,
  playerCueIndex,
  playerMediaStatus,
  toFaderLock,
  toPlayerState,
  type DeckId,
  type PlayerState,
  type PlaylistWait,
} from '../lib/playlistPlayer';
import { workerTimeout } from '../lib/workerTimer';
import type { CueShow } from '../types/cue';
import { useMusicFolder, type MusicFolder } from './useMusicFolder';
import { mediaCursorNow, type MediaAction, type MediaStatus, type ObsStatus } from './useObs';

export type { PlaylistWait } from '../lib/playlistPlayer';

const REALM = 'OBS_WEBSOCKET_DATA_REALM_GLOBAL';
/** What the playing panel is doing (`PlayerState`): read by every page, written only by the player. */
const PLAYER_SLOT = 'now-playing-widget.cuePlayer';
const PLAYER_EVENT = 'now-playing-widget/cue-player-changed';
/** Which panel plays the audio (`FaderLock`). */
const FADER_SLOT = 'now-playing-widget.cueFader';
const FADER_EVENT = 'now-playing-widget/cue-fader-changed';
/** A command from a panel that isn't playing, for the one that is. */
const COMMAND_EVENT = 'now-playing-widget/cue-player-command';

const LOCK_RENEW_MS = 2_000;
const LOCK_TTL_MS = 6_000;
/** Crossfade for a jump while a song plays. */
const JUMP_FADE_SEC = 1.5;
/** The next song is put on the audio clock this long before it starts; until then a reorder can still change it. */
const ARM_LEAD_SEC = 0.5;
/** Re-publishes the position this often while playing, so the overlays never drift. */
const HEARTBEAT_MS = 5_000;
/** A stored file length (read from the tags when the file was added) off by more than this from the decoded one is corrected. */
const DURATION_FIX_MS = 100;
/** Decoded songs kept in memory: the one playing, the next, and one to spare. */
const BUFFER_CACHE_SIZE = 4;
/** A panel that loses the player role fades out this fast. */
const HAND_OFF_FADE_SEC = 0.3;

const VOLUME_KEY = 'cuePlayer.volume';
const SAMPLE_RATE_KEY = 'cuePlayer.sampleRate';

function loadVolume(): number {
  try {
    const v = Number(localStorage.getItem(VOLUME_KEY));
    return localStorage.getItem(VOLUME_KEY) !== null && Number.isFinite(v) ? Math.min(Math.max(v, 0), 1) : 1;
  } catch {
    return 1;
  }
}

function loadSampleRate(): SampleRate {
  try {
    const v = Number(localStorage.getItem(SAMPLE_RATE_KEY));
    return (SAMPLE_RATES as readonly number[]).includes(v) ? (v as SampleRate) : DEFAULT_SAMPLE_RATE;
  } catch {
    return DEFAULT_SAMPLE_RATE;
  }
}

function store(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Private window: the setting just isn't remembered.
  }
}

function eventData(payload: unknown): Record<string, unknown> {
  const raw = payload as { eventData?: unknown } | undefined;
  const data = raw && typeof raw === 'object' && 'eventData' in raw ? raw.eventData : payload;
  return data && typeof data === 'object' ? (data as Record<string, unknown>) : {};
}

function newClientId(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : String(Math.random()).slice(2);
}

function message(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

type Command = { kind: 'action'; action: MediaAction } | { kind: 'seek'; ms: number };

function toCommand(value: unknown): Command | null {
  if (typeof value !== 'object' || value === null) return null;
  const v = value as Record<string, unknown>;
  if (v.kind === 'action' && (v.action === 'play' || v.action === 'pause' || v.action === 'stop' || v.action === 'restart')) {
    return { kind: 'action', action: v.action };
  }
  if (v.kind === 'seek' && typeof v.ms === 'number' && Number.isFinite(v.ms)) return { kind: 'seek', ms: v.ms };
  return null;
}

export interface PlaylistPlayer {
  /** The show is a playlist: `media` and the commands below replace the single-video ones. */
  active: boolean;
  media: MediaStatus | null;
  /** Why the last step (loading a song, a transition) failed, or null. */
  error: string | null;
  /** A gap counting down or a break waiting for Play. */
  wait: PlaylistWait | null;
  /** This panel plays the audio right now. */
  driving: boolean;
  /** Another panel plays the audio. */
  otherDriving: boolean;
  /** This panel's audio is switched on (Play audio here was clicked since it opened). */
  armed: boolean;
  /** Switches this panel's audio on and makes it the player. Call from a click. */
  arm: () => Promise<void>;
  folder: MusicFolder;
  /** Paths of the show's songs that aren't in the music folder (empty until the folder is read). */
  missingFiles: string[];
  /** Of `paths`, the ones that aren't in the music folder (none until the folder is read). */
  findMissing: (paths: string[]) => string[];
  volume: number;
  setVolume: (volume: number) => void;
  sampleRate: SampleRate;
  setSampleRate: (rate: SampleRate) => void;
  /** The rate the browser actually runs the audio at, once armed. */
  actualSampleRate: number | null;
  mediaAction: (action: MediaAction) => Promise<void>;
  seekMedia: (ms: number) => Promise<void>;
  nudgeMedia: (offsetMs: number) => Promise<void>;
}

/** The song the engine plays (or last played), and the channel it's on. */
interface Current {
  index: number;
  path: string;
  ch: DeckId;
}

/** The next song, planned on the audio clock. `armed` once its voice is scheduled. */
interface Plan {
  index: number;
  path: string;
  ch: DeckId;
  kind: 'crossfade' | 'cold' | 'gap';
  startCtx: number;
  fadeSec: number;
  armed: boolean;
}

type Mode = 'stopped' | 'playing' | 'paused' | 'ended';

interface Timer {
  ctxTime: number;
  fn: () => void;
  cancel: () => void;
}

/**
 * Playlist shows played in this browser tab. Every page (overlays included) follows the
 * player's published `PlayerState` to report `media` on the playlist's virtual timeline.
 * With `drive` (the streamer's control panel), a panel whose audio is armed plays the
 * songs with the Web Audio API, runs each transition on the audio clock, and carries out
 * commands; panels that aren't playing send theirs to the one that is. OBS hears it
 * through an Application Audio Capture source on the browser.
 */
export function usePlaylistPlayer({
  obsRef,
  status,
  show,
  drive,
  saveShow,
}: {
  obsRef: RefObject<OBSWebSocket | null>;
  status: ObsStatus;
  show: CueShow | null;
  drive: boolean;
  saveShow: (show: CueShow) => Promise<void>;
}): PlaylistPlayer {
  const active = isPlaylistShow(show);
  const connected = status === 'connected';
  const cues = useMemo(() => (active ? (show?.cues ?? []) : []), [active, show]);
  const folder = useMusicFolder(drive);
  /** The folder object changes every render; callbacks read it here so they stay stable. */
  const folderRef = useRef(folder);
  useEffect(() => {
    folderRef.current = folder;
  }, [folder]);

  /** Everything the callbacks need, current as of the last render. */
  const stateRef = useRef({ cues, show, index: folder.index as FolderIndex | null });
  useEffect(() => {
    stateRef.current = { cues, show, index: folder.index };
  }, [cues, show, folder.index]);

  // ── Published player state (every page) ────────────────────────────────────
  const [player, setPlayerState] = useState<PlayerState | null>(null);
  const playerRef = useRef<PlayerState | null>(null);
  const setPlayer = useCallback((next: PlayerState | null) => {
    playerRef.current = next;
    setPlayerState(next);
  }, []);

  const [clientId] = useState(newClientId);
  const ownerRef = useRef(false);
  const [driving, setDriving] = useState(false);
  const [otherDriving, setOtherDriving] = useState(false);
  const armedRef = useRef(false);
  const [armed, setArmed] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const publish = useCallback(
    async (next: PlayerState) => {
      setPlayer(next);
      const obs = obsRef.current;
      if (!obs || !ownerRef.current) return;
      const value = next as unknown as OBSRequestTypes['SetPersistentData']['slotValue'];
      await setPersistentData(obs, REALM, PLAYER_SLOT, value);
      await obs.call('BroadcastCustomEvent', { eventData: { type: PLAYER_EVENT, state: value } });
    },
    [obsRef, setPlayer],
  );

  // ── Engine and its state (the playing panel only) ──────────────────────────
  const engineRef = useRef<AudioEngine | null>(null);
  const [volume, setVolumeState] = useState(loadVolume);
  const volumeRef = useRef(volume);
  const [sampleRate, setSampleRateState] = useState(loadSampleRate);
  const sampleRateRef = useRef(sampleRate);
  const [actualSampleRate, setActualSampleRate] = useState<number | null>(null);

  const curRef = useRef<Current | null>(null);
  const planRef = useRef<Plan | null>(null);
  const modeRef = useRef<Mode>('stopped');
  const waitRef = useRef<PlaylistWait | null>(null);
  /** Bumped by every start, jump and stop, so older timers and "ended" events do nothing. */
  const genRef = useRef(0);
  const timersRef = useRef(new Set<Timer>());
  const buffersRef = useRef(new Map<string, Promise<AudioBuffer>>());

  /** Serialises everything that moves the audio, so a transition never races a jump. */
  const queueRef = useRef<Promise<unknown>>(Promise.resolve());
  const run = useCallback(<T,>(fn: () => Promise<T> | T): Promise<T> => {
    const next = queueRef.current.then(fn, fn);
    queueRef.current = next.catch(() => {});
    return next;
  }, []);

  /** Queues work started by the audio clock or another panel, reporting a failure in the panel. */
  const background = useCallback(
    (fn: () => Promise<void> | void, fallback: string) => {
      run(fn).catch((err: unknown) => setError(message(err, fallback)));
    },
    [run],
  );

  const getEngine = useCallback((): AudioEngine => {
    const engine = engineRef.current;
    if (!engine) throw new Error('Click Play audio here first');
    return engine;
  }, []);

  /** The own fader (`Cue.volume`) of the song at `path`, or null when it follows the master. */
  const ownVolumeFor = useCallback((path: string, hint: number): number | null => {
    const list = stateRef.current.cues;
    return list[cueIndexForPath(list, path, hint)]?.volume ?? null;
  }, []);

  // A song's fader changed (or was turned on or off) in the cue sheet: the playing song
  // (and the next one, if it's already on the clock) glides to it right away.
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    const cur = curRef.current;
    if (cur?.path) engine.setOwnVolume(cur.ch, ownVolumeFor(cur.path, cur.index));
    const plan = planRef.current;
    if (plan?.armed) engine.setOwnVolume(plan.ch, ownVolumeFor(plan.path, plan.index));
  }, [cues, ownVolumeFor]);

  // Timers on the audio clock. Background tabs slow plain timers, so these use worker
  // timers; while paused the clock stops, so they're cancelled and set again on resume.
  const armTimer = useCallback((timer: Timer) => {
    const engine = engineRef.current;
    if (!engine) return;
    timer.cancel = workerTimeout(() => {
      timersRef.current.delete(timer);
      timer.fn();
    }, Math.max(0, (timer.ctxTime - engine.now) * 1000));
  }, []);
  const at = useCallback(
    (ctxTime: number, fn: () => void) => {
      const timer: Timer = { ctxTime, fn, cancel: () => {} };
      timersRef.current.add(timer);
      if (engineRef.current?.running) armTimer(timer);
    },
    [armTimer],
  );
  const clearTimers = useCallback(() => {
    for (const t of timersRef.current) t.cancel();
    timersRef.current.clear();
  }, []);
  const holdTimers = useCallback(() => {
    for (const t of timersRef.current) t.cancel();
  }, []);
  const rearmTimers = useCallback(() => {
    for (const t of timersRef.current) armTimer(t);
  }, [armTimer]);

  const loadBuffer = useCallback(
    (path: string): Promise<AudioBuffer> => {
      const cache = buffersRef.current;
      const hit = cache.get(path);
      if (hit) {
        cache.delete(path);
        cache.set(path, hit);
        return hit;
      }
      const load = (async () => {
        const engine = getEngine();
        const musicFolder = folderRef.current;
        let index = stateRef.current.index;
        if (!index) {
          throw new Error(musicFolder.name ? `Allow access to the music folder “${musicFolder.name}”` : 'Choose the music folder first');
        }
        // A file added to the folder after it was read: read the folder again once.
        if (!findInFolder(index, path)) index = (await musicFolder.refresh()) ?? index;
        const file = await readFromFolder(index, path);
        try {
          return await engine.decode(file);
        } catch {
          throw new Error(`The browser can't play ${file.name}`);
        }
      })();
      cache.set(path, load);
      load.catch(() => cache.delete(path));
      while (cache.size > BUFFER_CACHE_SIZE) cache.delete(cache.keys().next().value as string);
      return load;
    },
    [getEngine],
  );

  /** The player's state right now, for publishing. */
  const snapshot = useCallback((): PlayerState => {
    const cur = curRef.current;
    const engine = engineRef.current;
    const mode = modeRef.current;
    if (!cur || !engine || mode === 'stopped') return { ...STOPPED, at: Date.now() };
    const pos = engine.position(cur.ch);
    const prev = playerRef.current;
    return {
      state: mode === 'playing' ? 'playing' : 'paused',
      index: cur.index,
      path: cur.path,
      offsetMs: pos !== null ? Math.max(0, Math.round(pos * 1000)) : prev?.path === cur.path ? prev.offsetMs : 0,
      at: Date.now(),
      ended: mode === 'ended',
      wait: waitRef.current,
    };
  }, []);

  const publishNow = useCallback(() => {
    publish(snapshot()).catch((err: unknown) => console.error('[usePlaylistPlayer] publishing failed:', err));
  }, [publish, snapshot]);

  // OBS used to say a file's real length once it played it; now the decoded buffer does.
  // Later songs' start times depend on it, so the player corrects the stored one.
  const fixedDurationsRef = useRef(new Set<string>());
  const fixDuration = useCallback(
    (path: string, durationMs: number) => {
      const current = stateRef.current.show;
      if (!ownerRef.current || !current) return;
      const file = current.cues.find((c) => c.file && samePath(c.file.path, path))?.file;
      if (!file || Math.abs(file.durationMs - durationMs) <= DURATION_FIX_MS) return;
      const key = `${path}\n${durationMs}`;
      if (fixedDurationsRef.current.has(key)) return;
      fixedDurationsRef.current.add(key);
      const fixed = current.cues.map((c) =>
        c.file && samePath(c.file.path, path) ? { ...c, file: { ...c.file, durationMs: Math.round(durationMs) } } : c,
      );
      saveShow({ ...current, cues: withPlaylistTimes(fixed) }).catch((err: unknown) =>
        console.error('[usePlaylistPlayer] correcting a file length failed:', err),
      );
    },
    [saveShow],
  );

  const setWait = useCallback((next: PlaylistWait | null) => {
    waitRef.current = next;
  }, []);

  // `startSong`, `planNext` and `songEnded` call each other; refs break the cycle.
  const startSongRef = useRef<(index: number, offsetSec: number, fadeSec: number, play: boolean) => Promise<void>>(async () => {});
  const planNextRef = useRef<(gen: number) => void>(() => {});

  /** A song played to its end: wait, or start the next, as its transition says. Runs in the queue. */
  const songEnded = useCallback(
    async (gen: number, index: number) => {
      const cur = curRef.current;
      if (gen !== genRef.current || !cur || cur.index !== index) return;
      const engine = getEngine();
      const { cues: list } = stateRef.current;
      const after = list[index + 1];
      const plan = planRef.current;
      if (!after) {
        modeRef.current = 'ended';
        setWait(null);
        publishNow();
        return;
      }
      if (plan && plan.index === index + 1) {
        if (plan.kind === 'gap') {
          modeRef.current = 'ended';
          setWait({ kind: 'gap', until: Date.now() + Math.max(0, plan.startCtx - engine.now) * 1000, nextIndex: plan.index });
          publishNow();
          return;
        }
        // A cold start or a fade that is on the clock takes over by itself.
        if (plan.armed) return;
      }
      // A blank with no file next: whatever the transition, the music stops there.
      if (isBreakCue(after)) {
        await startSongRef.current(index + 1, 0, 0, true);
        return;
      }
      if (effectiveTransition(list[index]).type === 'hold') {
        modeRef.current = 'ended';
        setWait({ kind: 'hold', nextIndex: index + 1 });
        publishNow();
        return;
      }
      // The next song wasn't ready in time (still loading, or it failed): start it now.
      await startSongRef.current(index + 1, 0, 0, true);
    },
    [getEngine, setWait, publishNow],
  );

  /** Puts the planned song on the audio clock. Runs in the queue, `ARM_LEAD_SEC` before it starts. */
  const armPlan = useCallback(
    async (gen: number, plan: Plan) => {
      if (gen !== genRef.current || planRef.current !== plan) return;
      const engine = getEngine();
      const cur = curRef.current;
      let buffer: AudioBuffer;
      try {
        buffer = await loadBuffer(plan.path);
      } catch (err) {
        setError(message(err, "Couldn't load the next song"));
        return;
      }
      if (gen !== genRef.current || planRef.current !== plan) return;
      // Late (a slow load): start now, with whatever is left of the fade.
      let startCtx = plan.startCtx;
      let fadeSec = plan.fadeSec;
      if (startCtx < engine.now + 0.02) {
        if (plan.kind === 'crossfade') fadeSec = Math.max(0.2, fadeSec - (engine.now - startCtx));
        startCtx = engine.now + 0.02;
      }
      engine.play(
        plan.ch,
        buffer,
        0,
        startCtx,
        plan.kind === 'crossfade' ? fadeSec : 0,
        () => background(() => songEnded(gen, plan.index), "Couldn't start the next song"),
        ownVolumeFor(plan.path, plan.index),
      );
      if (plan.kind === 'crossfade' && cur) engine.fadeOut(cur.ch, startCtx, fadeSec);
      plan.armed = true;
      at(startCtx, () => {
        background(() => {
          if (gen !== genRef.current || planRef.current !== plan) return;
          curRef.current = { index: plan.index, path: plan.path, ch: plan.ch };
          planRef.current = null;
          modeRef.current = 'playing';
          setWait(null);
          publishNow();
          fixDuration(plan.path, buffer.duration * 1000);
          planNextRef.current(gen);
        }, "Couldn't start the next song");
      });
    },
    [getEngine, loadBuffer, background, songEnded, at, setWait, publishNow, fixDuration, ownVolumeFor],
  );

  /** Plans how the playing song leads into the next one and preloads it. */
  const planNext = useCallback(
    (gen: number) => {
      planRef.current = null;
      const engine = engineRef.current;
      const cur = curRef.current;
      const voice = cur && engine?.voice(cur.ch);
      if (!engine || !cur || !voice) return;
      const { cues: list } = stateRef.current;
      const after = list[cur.index + 1];
      if (!after?.file) return;
      const t = effectiveTransition(list[cur.index]);
      if (t.type === 'hold') return;
      const endCtx = voice.zeroCtx + voice.buffer.duration;
      const fadeSec = t.type === 'crossfade' ? fadeLengthMs(list, cur.index) / 1000 : 0;
      const startCtx = t.type === 'crossfade' ? endCtx - fadeSec : t.type === 'gap' ? endCtx + t.ms / 1000 : endCtx;
      const plan: Plan = {
        index: cur.index + 1,
        path: after.file.path,
        ch: otherDeck(cur.ch),
        kind: t.type,
        startCtx,
        fadeSec,
        armed: false,
      };
      planRef.current = plan;
      // Load it now, so it's decoded long before it's due.
      loadBuffer(plan.path).catch((err: unknown) => setError(message(err, "Couldn't load the next song")));
      at(startCtx - ARM_LEAD_SEC, () => background(() => armPlan(gen, plan), "Couldn't start the next song"));
    },
    [loadBuffer, at, background, armPlan],
  );
  useEffect(() => {
    planNextRef.current = planNext;
  }, [planNext]);

  /**
   * Starts song `index` at `offsetSec` (blending over `fadeSec` from the playing song, or
   * cutting), playing or paused there. Runs in the queue.
   */
  const startSong = useCallback(
    async (index: number, offsetSec: number, fadeSec: number, play: boolean) => {
      const engine = getEngine();
      const { cues: list } = stateRef.current;
      const cue = list[index];
      if (isBreakCue(cue)) {
        // A blank with no file: the music stops (fading out of a playing song). A timed one
        // starts the next song after its silence, like a gap; otherwise Play starts it.
        const fading = fadeSec > 0 && modeRef.current === 'playing' && engine.running;
        genRef.current++;
        clearTimers();
        planRef.current = null;
        setError(null);
        const prev = curRef.current;
        if (fading) {
          for (const ch of ['A', 'B'] as const) engine.fadeOut(ch, engine.now, fadeSec);
        } else {
          engine.stopAll();
        }
        await engine.resume().catch(() => {});
        curRef.current = { index, path: '', ch: prev ? otherDeck(prev.ch) : 'A' };
        modeRef.current = 'ended';
        const hasNext = index + 1 < list.length;
        const leftMs = Math.max(0, (cue?.breakMs ?? 0) - offsetSec * 1000);
        if (hasNext && cue?.breakMs && play) {
          const gen = genRef.current;
          setWait({ kind: 'gap', until: Date.now() + leftMs, nextIndex: index + 1 });
          at(engine.now + leftMs / 1000, () => {
            background(() => (gen === genRef.current ? startSongRef.current(index + 1, 0, 0, true) : undefined), "Couldn't start the next song");
          });
        } else {
          setWait(hasNext ? { kind: 'hold', nextIndex: index + 1 } : null);
        }
        publishNow();
        return;
      }
      if (!cue?.file) throw new Error('That song has no file');
      const gen = ++genRef.current;
      clearTimers();
      planRef.current = null;
      setWait(null);
      setError(null);
      const buffer = await loadBuffer(cue.file.path);
      if (gen !== genRef.current) return;
      const prev = curRef.current;
      const ch = prev ? otherDeck(prev.ch) : 'A';
      const blend = fadeSec > 0 && play && modeRef.current === 'playing' && prev !== null && engine.voice(prev.ch) !== null;
      if (play) await engine.resume();
      const onEnded = () => background(() => songEnded(gen, index), "Couldn't start the next song");
      if (blend && prev) {
        engine.play(ch, buffer, offsetSec, engine.now, fadeSec, onEnded, cue.volume ?? null);
        engine.fadeOut(prev.ch, engine.now, fadeSec);
      } else {
        engine.stopAll();
        engine.play(ch, buffer, offsetSec, engine.now, 0, onEnded, cue.volume ?? null);
      }
      curRef.current = { index, path: cue.file.path, ch };
      modeRef.current = play ? 'playing' : 'paused';
      if (!play) await engine.suspend();
      publishNow();
      fixDuration(cue.file.path, buffer.duration * 1000);
      planNext(gen);
    },
    [getEngine, clearTimers, setWait, at, loadBuffer, background, songEnded, publishNow, fixDuration, planNext],
  );
  useEffect(() => {
    startSongRef.current = startSong;
  }, [startSong]);

  /** Silences everything and forgets the song. Runs in the queue. */
  const stopAll = useCallback(
    async (fadeSec = 0) => {
      genRef.current++;
      clearTimers();
      planRef.current = null;
      setWait(null);
      const engine = engineRef.current;
      if (engine) {
        if (fadeSec > 0 && engine.running) {
          for (const ch of ['A', 'B'] as const) engine.fadeOut(ch, engine.now, fadeSec);
        } else {
          engine.stopAll();
        }
        await engine.resume().catch(() => {});
      }
      curRef.current = null;
      modeRef.current = 'stopped';
    },
    [clearTimers, setWait],
  );

  /** Picks up where the published state says, when this panel becomes the player. Runs in the queue. */
  const resumeFromState = useCallback(async () => {
    const st = playerRef.current;
    const { cues: list } = stateRef.current;
    const index = playerCueIndex(list, st);
    const cue = list[index];
    if (st && st.state !== 'stopped' && isBreakCue(cue)) {
      await stopAll();
      curRef.current = { index, path: '', ch: 'A' };
      modeRef.current = 'ended';
      const w = st.wait;
      setWait(w);
      if (w?.kind === 'gap') {
        // A timed blank: count down what's left of its silence.
        const gen = genRef.current;
        const engine = getEngine();
        at(engine.now + Math.max(0, w.until - Date.now()) / 1000, () => {
          background(() => (gen === genRef.current ? startSong(w.nextIndex, 0, 0, true) : undefined), "Couldn't start the next song");
        });
      }
      publishNow();
      return;
    }
    if (!st || st.state === 'stopped' || !cue?.file) {
      await stopAll();
      return;
    }
    if (st.wait || st.ended) {
      await stopAll();
      curRef.current = { index, path: cue.file.path, ch: 'A' };
      modeRef.current = 'ended';
      const w = st.wait;
      if (w?.kind === 'gap') {
        const gen = genRef.current;
        const engine = getEngine();
        setWait(w);
        at(engine.now + Math.max(0, w.until - Date.now()) / 1000, () => {
          background(() => (gen === genRef.current ? startSong(w.nextIndex, 0, 0, true) : undefined), "Couldn't start the next song");
        });
      } else {
        setWait(w);
      }
      publishNow();
      return;
    }
    const offsetMs = st.offsetMs + (st.state === 'playing' ? Date.now() - st.at : 0);
    await startSong(index, offsetMs / 1000, 0, st.state === 'playing');
  }, [stopAll, getEngine, setWait, at, background, startSong, publishNow]);

  // ── Commands, run by the player ────────────────────────────────────────────
  const doAction = useCallback(
    async (action: MediaAction) => {
      const engine = getEngine();
      const { cues: list } = stateRef.current;
      const w = waitRef.current;
      const cur = curRef.current;
      setError(null);
      switch (action) {
        case 'play': {
          // A break whose Hold has a lead-in: count it down, then start the next song.
          const held = w?.kind === 'hold' ? list[w.nextIndex - 1]?.next : undefined;
          if (w?.kind === 'hold' && held?.type === 'hold' && held.ms > 0) {
            const gen = ++genRef.current;
            clearTimers();
            await engine.resume();
            const nextIndex = w.nextIndex;
            const path = list[nextIndex]?.file?.path;
            // Load it during the count, so it starts on time.
            if (path) loadBuffer(path).catch((err: unknown) => setError(message(err, "Couldn't load the next song")));
            setWait({ kind: 'gap', until: Date.now() + held.ms, nextIndex, leadIn: true });
            at(engine.now + held.ms / 1000, () => {
              background(() => (gen === genRef.current ? startSong(nextIndex, 0, 0, true) : undefined), "Couldn't start the next song");
            });
            publishNow();
            return;
          }
          if (w) return startSong(w.nextIndex, 0, 0, true);
          if (modeRef.current === 'paused' && cur) {
            await engine.resume();
            modeRef.current = 'playing';
            rearmTimers();
            publishNow();
            return;
          }
          if (modeRef.current === 'ended' && cur) return startSong(Math.min(cur.index + 1, list.length - 1), 0, 0, true);
          if (modeRef.current === 'playing') return;
          return startSong(0, 0, 0, true);
        }
        case 'pause':
          if (w?.kind === 'gap') {
            // A gap paused becomes a break: the next song waits for Play.
            genRef.current++;
            clearTimers();
            const plan = planRef.current;
            if (plan) engine.stop(plan.ch);
            planRef.current = null;
            setWait({ kind: 'hold', nextIndex: w.nextIndex });
            publishNow();
            return;
          }
          if (modeRef.current !== 'playing') return;
          holdTimers();
          await engine.suspend();
          modeRef.current = 'paused';
          publishNow();
          return;
        case 'stop':
          await stopAll();
          publishNow();
          return;
        case 'restart':
          return startSong(0, 0, 0, true);
      }
    },
    [getEngine, startSong, rearmTimers, publishNow, clearTimers, setWait, holdTimers, stopAll, loadBuffer, at, background],
  );

  const doSeek = useCallback(
    async (ms: number) => {
      const pos = playlistPosition(stateRef.current.cues, ms);
      if (!pos) throw new Error('The playlist is empty');
      const mode = modeRef.current;
      const waiting = waitRef.current !== null;
      const same = pos.index === curRef.current?.index && (mode === 'playing' || mode === 'paused') && !waiting;
      // While a song plays, blend into another one; paused stays paused; from a gap, a
      // break or a stop, the target just starts.
      const fade = !same && mode === 'playing' && !waiting ? JUMP_FADE_SEC : 0;
      await startSong(pos.index, pos.offsetMs / 1000, fade, mode !== 'paused' || waiting);
    },
    [startSong],
  );

  const execute = useCallback(
    (cmd: Command) => run(() => (cmd.kind === 'action' ? doAction(cmd.action) : doSeek(cmd.ms))),
    [run, doAction, doSeek],
  );

  // ── Player role (fader lock) ───────────────────────────────────────────────
  const writeLock = useCallback(
    async (obs: OBSWebSocket, release = false) => {
      const lock = release ? {} : { owner: clientId, until: Date.now() + LOCK_TTL_MS };
      await setPersistentData(obs, REALM, FADER_SLOT, lock);
    },
    [clientId],
  );

  /** Stops being the player: fade out and forget, without publishing (the new player does). */
  const resign = useCallback(() => {
    if (!ownerRef.current) return;
    ownerRef.current = false;
    setDriving(false);
    void run(() => stopAll(HAND_OFF_FADE_SEC));
  }, [run, stopAll]);

  /** Renews or takes the player role. Only an armed panel holds it. */
  const claim = useCallback(
    async (force: boolean) => {
      const obs = obsRef.current;
      if (!obs) return;
      const { slotValue } = await obs.call('GetPersistentData', { realm: REALM, slotName: FADER_SLOT });
      const lock = toFaderLock(slotValue);
      const mine = lock?.owner === clientId;
      const free = !lock || lock.until < Date.now() || mine;
      setOtherDriving(!free);
      if (!armedRef.current || (!force && !free)) {
        resign();
        return;
      }
      await writeLock(obs);
      setOtherDriving(false);
      if (force && lock && !mine) await obs.call('BroadcastCustomEvent', { eventData: { type: FADER_EVENT } });
      if (!ownerRef.current) {
        ownerRef.current = true;
        setDriving(true);
        void run(resumeFromState).catch((err: unknown) => setError(message(err, "Couldn't pick up the playlist")));
      }
    },
    [obsRef, clientId, writeLock, resign, run, resumeFromState],
  );

  const renew = useCallback(
    () => void claim(false).catch((err: unknown) => console.error('[usePlaylistPlayer] player lock failed:', err)),
    [claim],
  );

  useEffect(() => {
    const obs = obsRef.current;
    if (!drive || !connected || !obs || !active) {
      resign();
      setOtherDriving(false);
      return;
    }
    const socket = obs;
    renew();
    const id = setInterval(renew, LOCK_RENEW_MS);
    return () => {
      clearInterval(id);
      if (ownerRef.current) void writeLock(socket, true).catch(() => {});
      resign();
    };
  }, [obsRef, drive, connected, active, renew, resign, writeLock]);

  const arm = useCallback(async () => {
    setError(null);
    // Created inside the click, so the browser lets it make sound.
    if (!engineRef.current) {
      engineRef.current = new AudioEngine(sampleRateRef.current, volumeRef.current);
      setActualSampleRate(engineRef.current.sampleRate);
    }
    const resumed = engineRef.current.resume();
    if (folderRef.current.needsAccess) await folderRef.current.grant();
    await resumed;
    armedRef.current = true;
    setArmed(true);
    await claim(true);
  }, [claim]);

  // ── Following the player (every page) ──────────────────────────────────────
  useEffect(() => {
    const obs = obsRef.current;
    if (!connected || !obs || !active) {
      setPlayer(null);
      return;
    }
    const socket = obs;
    let cancelled = false;
    void (async () => {
      try {
        const { slotValue } = await socket.call('GetPersistentData', { realm: REALM, slotName: PLAYER_SLOT });
        if (!cancelled && !ownerRef.current) setPlayer(toPlayerState(slotValue));
      } catch (err) {
        console.error('[usePlaylistPlayer] reading the player state failed:', err);
      }
    })();
    const onEvent = (payload: unknown) => {
      const data = eventData(payload);
      if (data.type === PLAYER_EVENT) {
        if (!ownerRef.current) setPlayer(toPlayerState(data.state));
      } else if (data.type === FADER_EVENT) {
        if (drive) renew();
      } else if (data.type === COMMAND_EVENT) {
        const cmd = toCommand(data.cmd);
        if (cmd && data.to === clientId && ownerRef.current) {
          execute(cmd).catch((err: unknown) => setError(message(err, 'A command from another panel failed')));
        }
      }
    };
    socket.on('CustomEvent', onEvent);
    return () => {
      cancelled = true;
      socket.off('CustomEvent', onEvent);
    };
  }, [obsRef, connected, active, drive, clientId, renew, execute, setPlayer]);

  // ── Keeping the plan and the overlays current (the player) ─────────────────
  // A reorder, a new transition or a corrected length changes what comes next: plan again
  // unless the next song is already on the clock.
  useEffect(() => {
    if (!driving) return;
    void run(() => {
      const cur = curRef.current;
      if (!cur) return;
      // A break has no file to find it by: it keeps its place.
      const index = cur.path ? cueIndexForPath(cues, cur.path, cur.index) : cur.index;
      if (index !== cur.index) {
        curRef.current = { ...cur, index };
        publishNow();
      }
      // While a song plays with nothing armed yet, the only timer waiting is the plan's.
      if (modeRef.current === 'playing' && index >= 0 && !planRef.current?.armed) {
        clearTimers();
        planNext(genRef.current);
      }
    });
  }, [driving, cues, run, publishNow, clearTimers, planNext]);

  useEffect(() => {
    if (!driving) return;
    const id = setInterval(() => {
      if (modeRef.current === 'playing') publishNow();
    }, HEARTBEAT_MS);
    return () => clearInterval(id);
  }, [driving, publishNow]);

  // The show stopped being a playlist (or this page closed): silence it.
  useEffect(() => {
    if (active) return;
    void run(() => stopAll());
  }, [active, run, stopAll]);
  useEffect(
    () => () => {
      const engine = engineRef.current;
      engineRef.current = null;
      void engine?.close();
    },
    [],
  );

  // ── Settings ───────────────────────────────────────────────────────────────
  const setVolume = useCallback((next: number) => {
    const v = Math.min(Math.max(next, 0), 1);
    volumeRef.current = v;
    setVolumeState(v);
    store(VOLUME_KEY, String(v));
    engineRef.current?.setVolume(v);
  }, []);

  const setSampleRate = useCallback(
    (rate: SampleRate) => {
      sampleRateRef.current = rate;
      setSampleRateState(rate);
      store(SAMPLE_RATE_KEY, String(rate));
      if (!engineRef.current) return;
      // A context's rate is fixed: build a new one and carry on from the same spot.
      void run(async () => {
        const before = ownerRef.current ? snapshot() : null;
        await stopAll();
        const old = engineRef.current;
        engineRef.current = new AudioEngine(rate, volumeRef.current);
        buffersRef.current.clear();
        await old?.close();
        await engineRef.current.resume().catch(() => {});
        setActualSampleRate(engineRef.current.sampleRate);
        if (before && ownerRef.current) {
          playerRef.current = before;
          await resumeFromState();
        }
      }).catch((err: unknown) => setError(message(err, "Couldn't switch the sample rate")));
    },
    [run, snapshot, stopAll, resumeFromState],
  );

  // ── Commands (the panel's buttons and helpers' commands) ───────────────────
  /** Runs a command here when this panel plays the audio, else sends it to the panel that does. */
  const send = useCallback(
    async (cmd: Command) => {
      if (ownerRef.current) return execute(cmd);
      const obs = obsRef.current;
      if (!obs) throw new Error('Not connected to OBS');
      const { slotValue } = await obs.call('GetPersistentData', { realm: REALM, slotName: FADER_SLOT });
      const lock = toFaderLock(slotValue);
      if (!lock || lock.until < Date.now()) {
        throw new Error(
          drive
            ? 'No control panel is playing the audio. Click Play audio here first.'
            : "The streamer's control panel isn't playing the audio yet.",
        );
      }
      await obs.call('BroadcastCustomEvent', { eventData: { type: COMMAND_EVENT, to: lock.owner, cmd } });
    },
    [execute, obsRef, drive],
  );

  const mediaAction = useCallback((action: MediaAction) => send({ kind: 'action', action }), [send]);
  const seekMedia = useCallback((ms: number) => send({ kind: 'seek', ms: Math.max(0, ms) }), [send]);

  const media = useMemo(() => (active ? playerMediaStatus(cues, player) : null), [active, cues, player]);
  const mediaRef = useRef(media);
  useEffect(() => {
    mediaRef.current = media;
  }, [media]);
  const nudgeMedia = useCallback(
    async (offsetMs: number) => {
      const current = mediaRef.current;
      if (!current || current.state === 'stopped') throw new Error('Nothing is playing');
      const last = Math.max(0, (current.durationMs ?? 0) - 1);
      await seekMedia(Math.min(Math.max(0, mediaCursorNow(current) + offsetMs), last));
    },
    [seekMedia],
  );

  const folderIndex = folder.index;
  const findMissing = useCallback(
    (paths: string[]) => (folderIndex ? paths.filter((p) => !findInFolder(folderIndex, p)) : []),
    [folderIndex],
  );
  const missingFiles = useMemo(
    () => findMissing(cues.flatMap((c) => (c.file ? [c.file.path] : []))),
    [findMissing, cues],
  );

  return {
    active,
    media,
    error,
    wait: active ? (player?.wait ?? null) : null,
    driving,
    otherDriving,
    armed,
    arm,
    folder,
    missingFiles,
    findMissing,
    volume,
    setVolume,
    sampleRate,
    setSampleRate,
    actualSampleRate,
    mediaAction,
    seekMedia,
    nudgeMedia,
  };
}
