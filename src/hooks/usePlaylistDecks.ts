import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import type OBSWebSocket from 'obs-websocket-js';
import type { OBSRequestTypes } from 'obs-websocket-js';
import {
  cueIndexForPath,
  isPlaylistShow,
  playlistDurationMs,
  playlistPosition,
  samePath,
  withPlaylistTimes,
} from '../lib/cueSheet';
import {
  OBS_ENDED,
  OBS_PAUSED,
  OBS_PLAYING,
  applyFadeStep,
  checkDeck,
  deckMediaStatus,
  deckNames,
  effectiveTransition,
  ensurePlaying,
  fadeLengthMs,
  fixDeck,
  getVolume,
  loadDeckFile,
  loadedFile,
  mediaAction as deckAction,
  mediaState,
  otherDeck,
  setMuted,
  setOpacity,
  setVolume,
  toFaderLock,
  toLiveDeck,
  type DeckCheck,
  type DeckId,
  type FaderLock,
  type LiveDeck,
} from '../lib/playlistDecks';
import { workerSleep, workerTimeout } from '../lib/workerTimer';
import type { CueShow } from '../types/cue';
import { mediaCursorNow, type MediaAction, type MediaStatus, type ObsStatus } from './useObs';

const REALM = 'OBS_WEBSOCKET_DATA_REALM_GLOBAL';
/** Which deck is on air: read by every page, written only by the driving panel. */
const DECK_SLOT = 'now-playing-widget.cueDeck';
const DECK_EVENT = 'now-playing-widget/cue-deck-changed';
/** Which panel drives the decks (`FaderLock`). */
const FADER_SLOT = 'now-playing-widget.cueFader';
const FADER_EVENT = 'now-playing-widget/cue-fader-changed';

const LOCK_RENEW_MS = 2_000;
const LOCK_TTL_MS = 6_000;
/** Crossfade for a jump or Next while a song plays. */
const JUMP_FADE_MS = 1_500;
/** A cold start fires this much before the end, to cover the request's own delay. */
const COLD_LEAD_MS = 40;
/** Time between crossfade steps (25 a second). */
const FADE_STEP_MS = 40;
/** Seeks this close to a file's start just play it from the top. */
const MIN_FILE_SEEK_MS = 250;
/** A timed transition only runs once OBS's cursor is within this of the planned point. */
const TRANSITION_EARLY_MS = 1_500;
/** A stored file length off by more than this from OBS's is corrected. */
const DURATION_FIX_MS = 500;

/** A song waiting to start: counting down a gap, or held for Play (a break). */
export type PlaylistWait = { kind: 'gap'; until: number; nextIndex: number } | { kind: 'hold'; nextIndex: number };

export interface PlaylistDecks {
  /** The show is a playlist: `media` and the commands below replace the single-video ones. */
  active: boolean;
  media: MediaStatus | null;
  mediaError: string | null;
  /** The file on the live deck, or null. */
  loadedFile: string | null;
  /** Why the last automatic step (preload, transition) failed, or null. */
  error: string | null;
  /** A gap or break in progress. Only the driving panel knows it. */
  wait: PlaylistWait | null;
  /** This panel drives the decks (holds the fader lock). */
  driving: boolean;
  mediaAction: (action: MediaAction) => Promise<void>;
  seekMedia: (ms: number) => Promise<void>;
  nudgeMedia: (offsetMs: number) => Promise<void>;
  checkDecks: () => Promise<DeckCheck[]>;
  fixDecks: () => Promise<void>;
}

interface Preloaded {
  deck: DeckId;
  index: number;
  path: string;
  offsetMs: number;
}

function eventType(payload: unknown): unknown {
  const raw = payload as { type?: unknown; eventData?: { type?: unknown } } | undefined;
  return raw?.type ?? raw?.eventData?.type;
}

function newClientId(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : String(Math.random()).slice(2);
}

/**
 * Playlist shows on one or two OBS Media Sources ("decks"). Every page follows the live
 * deck to report `media` on the playlist's virtual timeline. With `drive` (the streamer's
 * control panel), the panel holding the fader lock also preloads the next song on the
 * idle deck, runs each song's transition into the next (crossfade, cold start, gap, hold)
 * and carries out jumps.
 */
export function usePlaylistDecks({
  obsRef,
  status,
  show,
  drive,
  pollMs,
  driftMs,
  saveShow,
}: {
  obsRef: RefObject<OBSWebSocket | null>;
  status: ObsStatus;
  show: CueShow | null;
  drive: boolean;
  pollMs: number;
  driftMs: number;
  saveShow: (show: CueShow) => Promise<void>;
}): PlaylistDecks {
  const active = isPlaylistShow(show);
  const connected = status === 'connected';
  const names = deckNames(active ? show : null);
  const nameA = names.A;
  const nameB = names.B;
  const twoDecks = active && Boolean(nameA && nameB);
  const cues = show?.cues;

  // ── Which file each deck holds ─────────────────────────────────────────────
  const [files, setFiles] = useState<Record<DeckId, string | null>>({ A: null, B: null });
  useEffect(() => {
    const obs = obsRef.current;
    if (!connected || !obs || !active) {
      setFiles({ A: null, B: null });
      return;
    }
    const socket = obs;
    let cancelled = false;
    async function read(deck: DeckId) {
      const name = deck === 'A' ? nameA : nameB;
      try {
        const path = name ? await loadedFile(socket, name) : null;
        if (!cancelled) setFiles((f) => (f[deck] === path ? f : { ...f, [deck]: path }));
      } catch (err) {
        console.error(`[usePlaylistDecks] reading deck ${deck} failed:`, err);
      }
    }
    const onSettings = ({ inputName }: { inputName: string }) => {
      if (inputName === nameA) void read('A');
      if (inputName === nameB) void read('B');
    };
    socket.on('InputSettingsChanged', onSettings);
    void read('A');
    void read('B');
    return () => {
      cancelled = true;
      socket.off('InputSettingsChanged', onSettings);
    };
  }, [obsRef, connected, active, nameA, nameB]);

  // ── Live deck record ───────────────────────────────────────────────────────
  const [live, setLiveState] = useState<LiveDeck | null>(null);
  /** Updated at once on our own writes, so a command right after a swap sees it. */
  const liveRef = useRef<LiveDeck | null>(null);
  const setLive = useCallback((next: LiveDeck | null) => {
    liveRef.current = next;
    setLiveState(next);
  }, []);
  useEffect(() => {
    const obs = obsRef.current;
    if (!connected || !obs || !active) return;
    const socket = obs;
    let cancelled = false;
    async function read() {
      try {
        const { slotValue } = await socket.call('GetPersistentData', { realm: REALM, slotName: DECK_SLOT });
        if (!cancelled) setLive(toLiveDeck(slotValue));
      } catch (err) {
        console.error('[usePlaylistDecks] reading the live deck failed:', err);
      }
    }
    const onEvent = (payload: unknown) => {
      if (eventType(payload) === DECK_EVENT) void read();
    };
    socket.on('CustomEvent', onEvent);
    void read();
    return () => {
      cancelled = true;
      socket.off('CustomEvent', onEvent);
    };
  }, [obsRef, connected, active, setLive]);

  const writeLive = useCallback(
    async (deck: DeckId, index: number) => {
      const record: LiveDeck = { deck, index, at: Date.now() };
      setLive(record);
      const obs = obsRef.current;
      if (!obs) return;
      await obs.call('SetPersistentData', {
        realm: REALM,
        slotName: DECK_SLOT,
        slotValue: record as unknown as OBSRequestTypes['SetPersistentData']['slotValue'],
      });
      await obs.call('BroadcastCustomEvent', { eventData: { type: DECK_EVENT } });
    },
    [obsRef, setLive],
  );

  const liveDeck: DeckId = twoDecks && live ? live.deck : 'A';
  const liveName = liveDeck === 'A' ? nameA : nameB;
  const liveIndex =
    active && cues ? cueIndexForPath(cues, files[liveDeck], live && live.deck === liveDeck ? live.index : -1) : -1;

  /** Everything the callbacks need, current as of the last render. */
  const stateRef = useRef({
    cues: cues ?? [],
    names,
    twoDecks,
    liveIndex,
    totalMs: 0,
    show,
  });
  useEffect(() => {
    stateRef.current = {
      cues: cues ?? [],
      names: { A: nameA, B: nameB },
      twoDecks,
      liveIndex,
      totalMs: playlistDurationMs(cues ?? []),
      show,
    };
  }, [cues, nameA, nameB, twoDecks, liveIndex, show]);

  // ── Fader lock: which panel drives ─────────────────────────────────────────
  const [clientId] = useState(newClientId);
  const ownerRef = useRef(false);
  const [driving, setDriving] = useState(false);
  /** Each deck's normal volume while a crossfade runs (stored in the lock for crash recovery). */
  const fadeBaseRef = useRef<Record<DeckId, number> | null>(null);
  /** Serialises everything that moves the decks, so a preload never races a swap. */
  const queueRef = useRef<Promise<unknown>>(Promise.resolve());
  const run = useCallback(<T,>(fn: () => Promise<T>): Promise<T> => {
    const next = queueRef.current.then(fn, fn);
    queueRef.current = next.catch(() => {});
    return next;
  }, []);
  const preloadRef = useRef<Preloaded | null>(null);
  const [preloadTick, bumpPreload] = useState(0);
  const fadingRef = useRef<{ abort: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const writeLock = useCallback(
    async (obs: OBSWebSocket, release = false) => {
      const lock: FaderLock | Record<string, never> = release
        ? {}
        : { owner: clientId, until: Date.now() + LOCK_TTL_MS, fade: fadeBaseRef.current };
      await obs.call('SetPersistentData', {
        realm: REALM,
        slotName: FADER_SLOT,
        slotValue: lock as unknown as OBSRequestTypes['SetPersistentData']['slotValue'],
      });
    },
    [clientId],
  );

  /** Puts the decks in a clean state when this panel starts driving: live deck on, idle deck muted and hidden. */
  const reset = useCallback(
    async (leftoverFade: Record<DeckId, number> | null) => {
      const obs = obsRef.current;
      const st = stateRef.current;
      if (!obs || !st.twoDecks) return;
      const liveId = liveRef.current?.deck ?? 'A';
      const idleId = otherDeck(liveId);
      if (leftoverFade) {
        await setVolume(obs, st.names.A, leftoverFade.A);
        await setVolume(obs, st.names.B, leftoverFade.B);
      }
      await setMuted(obs, st.names[liveId], false);
      await setOpacity(obs, st.names[liveId], 1);
      const idle = await mediaState(obs, st.names[idleId]);
      if (idle.mediaState === OBS_PLAYING) await deckAction(obs, st.names[idleId], 'pause');
      await setMuted(obs, st.names[idleId], true);
      await setOpacity(obs, st.names[idleId], 0);
      preloadRef.current = null;
      bumpPreload((n) => n + 1);
    },
    [obsRef],
  );

  const claim = useCallback(
    async (force: boolean) => {
      const obs = obsRef.current;
      if (!obs) return;
      const { slotValue } = await obs.call('GetPersistentData', { realm: REALM, slotName: FADER_SLOT });
      const lock = toFaderLock(slotValue);
      const free = !lock || lock.until < Date.now() || lock.owner === clientId;
      if (!force && !free) {
        ownerRef.current = false;
        setDriving(false);
        return;
      }
      await writeLock(obs);
      if (force && lock && lock.owner !== clientId) {
        await obs.call('BroadcastCustomEvent', { eventData: { type: FADER_EVENT } });
      }
      if (!ownerRef.current) {
        ownerRef.current = true;
        setDriving(true);
        // A lock taken from another panel may carry a fade it never finished.
        const leftover = lock && lock.owner !== clientId ? lock.fade : null;
        void run(() => reset(leftover)).catch((err: unknown) => console.error('[usePlaylistDecks] reset failed:', err));
      }
    },
    [obsRef, clientId, writeLock, run, reset],
  );

  useEffect(() => {
    const obs = obsRef.current;
    if (!drive || !connected || !obs || !active) {
      ownerRef.current = false;
      setDriving(false);
      return;
    }
    const socket = obs;
    const renew = () => void claim(false).catch((err: unknown) => console.error('[usePlaylistDecks] fader lock failed:', err));
    const onEvent = (payload: unknown) => {
      if (eventType(payload) === FADER_EVENT) renew();
    };
    socket.on('CustomEvent', onEvent);
    renew();
    const id = setInterval(renew, LOCK_RENEW_MS);
    return () => {
      clearInterval(id);
      socket.off('CustomEvent', onEvent);
      if (ownerRef.current) void writeLock(socket, true).catch(() => {});
      ownerRef.current = false;
    };
  }, [obsRef, drive, connected, active, claim, writeLock]);

  /** Commands from this panel make it the driver, so the dock and a tab never both move the decks. */
  const takeOver = useCallback(async () => {
    if (drive) await claim(true);
  }, [drive, claim]);

  // ── Media status of the live deck ──────────────────────────────────────────
  const [media, setMedia] = useState<MediaStatus | null>(null);
  /**
   * The live deck and song `media` was read for. Right after a swap, `media` still holds
   * the old deck's position until the next poll; anything that acts on the timeline
   * checks this first, so it never mixes the old position with the new song.
   */
  const [mediaKey, setMediaKey] = useState<string | null>(null);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const mediaRef = useRef<MediaStatus | null>(null);
  const pollNowRef = useRef<() => void>(() => {});

  // OBS knows a file's real length once it plays it; MediaInfo's can be a little off (VBR
  // MP3s especially). Later songs' start times depend on it, so the driver corrects it.
  const fixedDurationsRef = useRef(new Set<string>());
  const fixDuration = useCallback(
    (index: number, durationMs: number) => {
      const { show: current, twoDecks: both } = stateRef.current;
      const file = current?.cues[index]?.file;
      if (!current || !file || Math.abs(file.durationMs - durationMs) <= DURATION_FIX_MS) return;
      const key = `${file.path}\n${durationMs}`;
      if (fixedDurationsRef.current.has(key)) return;
      fixedDurationsRef.current.add(key);
      const fixed = current.cues.map((c) =>
        c.file && samePath(c.file.path, file.path) ? { ...c, file: { ...c.file, durationMs } } : c,
      );
      saveShow({ ...current, cues: withPlaylistTimes(fixed, both) }).catch((err: unknown) =>
        console.error('[usePlaylistDecks] correcting a file length failed:', err),
      );
    },
    [saveShow],
  );

  const mediaKeyRef = useRef<string | null>(null);
  useEffect(() => {
    mediaKeyRef.current = mediaKey;
  }, [mediaKey]);
  useEffect(() => {
    function update(next: MediaStatus | null, key: string | null = null) {
      mediaRef.current = next;
      setMedia(next);
      setMediaKey(key);
    }
    if (!connected || !active || !liveName) {
      update(null);
      setMediaError(null);
      return;
    }
    let inFlight = false;
    let cancelled = false;
    async function poll() {
      const obs = obsRef.current;
      if (inFlight || !obs) return;
      inFlight = true;
      try {
        const res = await mediaState(obs, liveName);
        if (cancelled) return;
        const now = Date.now();
        const st = stateRef.current;
        const next = deckMediaStatus(st.cues, st.liveIndex, res, st.totalMs, now);
        const key = `${liveName}:${st.liveIndex}`;
        // Only once the file has clearly been playing a while: just after a swap, OBS can
        // still report the previous file's length.
        if (drive && ownerRef.current && st.liveIndex >= 0 && res.mediaState === OBS_PLAYING && (res.mediaCursor ?? 0) > 2_000) {
          if (res.mediaDuration) fixDuration(st.liveIndex, res.mediaDuration);
        }
        const prev = mediaRef.current;
        if (
          !prev ||
          mediaKeyRef.current !== key ||
          prev.state !== next.state ||
          prev.durationMs !== next.durationMs ||
          prev.limitMs !== next.limitMs ||
          prev.ended !== next.ended ||
          Math.abs(mediaCursorNow(prev, now) - next.cursorMs) > driftMs
        ) {
          update(next, key);
        }
        setMediaError(null);
      } catch (err) {
        if (cancelled) return;
        update(null);
        setMediaError(`Can't read OBS source "${liveName}"${err instanceof Error && err.message ? `: ${err.message}` : '.'}`);
      } finally {
        inFlight = false;
      }
    }
    pollNowRef.current = () => void poll();
    void poll();
    const id = setInterval(() => void poll(), pollMs);
    return () => {
      cancelled = true;
      pollNowRef.current = () => {};
      clearInterval(id);
    };
  }, [obsRef, connected, active, liveName, pollMs, driftMs, drive, fixDuration]);

  // A swap, a new file or a reordered list moves the virtual cursor: show it now.
  useEffect(() => {
    pollNowRef.current();
  }, [cues, liveIndex, liveDeck]);

  // ── Deck moves (all run through `run`) ─────────────────────────────────────
  const getObs = useCallback((): OBSWebSocket => {
    const obs = obsRef.current;
    if (!obs) throw new Error('Not connected to OBS');
    return obs;
  }, [obsRef]);

  /** Loads song `index` on `deck`, muted, hidden and paused at `offsetMs`. Never the live deck. */
  const preload = useCallback(
    async (deck: DeckId, index: number, offsetMs: number) => {
      const obs = getObs();
      const st = stateRef.current;
      const name = st.names[deck];
      const file = st.cues[index]?.file;
      if (!name || !file) throw new Error('That song has no file');
      await setMuted(obs, name, true);
      await setOpacity(obs, name, 0);
      await loadDeckFile(obs, name, file.path);
      setFiles((f) => ({ ...f, [deck]: file.path }));
      await deckAction(obs, name, 'pause');
      await obs.call('SetMediaInputCursor', { inputName: name, mediaCursor: offsetMs > MIN_FILE_SEEK_MS ? Math.round(offsetMs) : 0 });
      preloadRef.current = { deck, index, path: file.path, offsetMs };
    },
    [getObs],
  );

  /** One deck: put the song's file in deck A and start it, the way a single source works. */
  const startSingle = useCallback(
    async (index: number, offsetMs: number, play: boolean) => {
      const obs = getObs();
      const st = stateRef.current;
      const file = st.cues[index]?.file;
      if (!file) throw new Error('That song has no file');
      await writeLive('A', index);
      await loadDeckFile(obs, st.names.A, file.path);
      setFiles((f) => ({ ...f, A: file.path }));
      if (offsetMs > MIN_FILE_SEEK_MS) await obs.call('SetMediaInputCursor', { inputName: st.names.A, mediaCursor: Math.round(offsetMs) });
      await deckAction(obs, st.names.A, play ? 'play' : 'pause');
      pollNowRef.current();
      if (play) await ensurePlaying(obs, st.names.A, file.path);
    },
    [getObs, writeLive],
  );

  /**
   * Two decks: puts song `index` on the idle deck (or uses it if it's already preloaded
   * there) and makes it live, with a crossfade of `fadeMs` or a cut.
   */
  const swapTo = useCallback(
    async (index: number, offsetMs: number, fadeMs: number, play: boolean) => {
      const obs = getObs();
      const st = stateRef.current;
      const outDeck = liveRef.current?.deck ?? 'A';
      const inDeck = otherDeck(outDeck);
      const outName = st.names[outDeck];
      const inName = st.names[inDeck];
      const file = st.cues[index]?.file;
      if (!file) throw new Error('That song has no file');

      const pre = preloadRef.current;
      const ready =
        pre && pre.deck === inDeck && pre.index === index && samePath(pre.path, file.path) && Math.abs(pre.offsetMs - offsetMs) < 50;
      if (!ready) await preload(inDeck, index, offsetMs);
      preloadRef.current = null;
      const outState = (await mediaState(obs, outName)).mediaState;

      if (!play) {
        await setOpacity(obs, inName, 1);
        await setMuted(obs, inName, false);
        await writeLive(inDeck, index);
        if (outState === OBS_PLAYING) await deckAction(obs, outName, 'pause');
        await setMuted(obs, outName, true);
        await setOpacity(obs, outName, 0);
        return;
      }

      if (fadeMs <= 0 || outState !== OBS_PLAYING) {
        await setOpacity(obs, inName, 1);
        await setMuted(obs, inName, false);
        await deckAction(obs, inName, 'play');
        await writeLive(inDeck, index);
        if (outState === OBS_PLAYING || outState === OBS_PAUSED) await deckAction(obs, outName, 'pause');
        await setMuted(obs, outName, true);
        await setOpacity(obs, outName, 0);
        pollNowRef.current();
        await ensurePlaying(obs, inName, file.path);
        return;
      }

      // Crossfade: both decks play, the volumes follow `fadeGains`, then the old deck rests.
      const base = { [outDeck]: await getVolume(obs, outName), [inDeck]: await getVolume(obs, inName) } as Record<DeckId, number>;
      fadeBaseRef.current = base;
      await writeLock(obs);
      await setVolume(obs, inName, 0);
      await setMuted(obs, inName, false);
      await deckAction(obs, inName, 'play');
      // The song coming in is live from the start of the fade, so Now Playing switches now.
      await writeLive(inDeck, index);
      const fade = { abort: false };
      fadingRef.current = fade;
      try {
        const started = performance.now();
        for (;;) {
          const t = fade.abort ? 1 : Math.min(1, (performance.now() - started) / fadeMs);
          await applyFadeStep(obs, { name: outName, base: base[outDeck] }, { name: inName, base: base[inDeck] }, t);
          if (t >= 1) break;
          await workerSleep(FADE_STEP_MS);
        }
      } finally {
        fadingRef.current = null;
        await deckAction(obs, outName, 'pause').catch(() => {});
        await setMuted(obs, outName, true).catch(() => {});
        await setVolume(obs, outName, base[outDeck]).catch(() => {});
        await setVolume(obs, inName, base[inDeck]).catch(() => {});
        await setOpacity(obs, outName, 0);
        await setOpacity(obs, inName, 1);
        fadeBaseRef.current = null;
        await writeLock(obs).catch(() => {});
        pollNowRef.current();
      }
    },
    [getObs, preload, writeLive, writeLock],
  );

  const startAt = useCallback(
    (index: number, offsetMs: number, fadeMs: number, play: boolean) =>
      stateRef.current.twoDecks ? swapTo(index, offsetMs, fadeMs, play) : startSingle(index, offsetMs, play),
    [swapTo, startSingle],
  );

  /** Ends a running crossfade at once (it jumps to its end state), so a jump can use the deck. */
  function abortFade() {
    if (fadingRef.current) fadingRef.current.abort = true;
  }

  // ── Gaps and breaks ────────────────────────────────────────────────────────
  const [wait, setWaitState] = useState<PlaylistWait | null>(null);
  const waitRef = useRef<PlaylistWait | null>(null);
  const gapCancelRef = useRef<() => void>(() => {});
  const setWait = useCallback((next: PlaylistWait | null) => {
    gapCancelRef.current();
    gapCancelRef.current = () => {};
    waitRef.current = next;
    setWaitState(next);
  }, []);

  /** The live song whose transition already ran, so a timer and the "ended" event don't both start the next one. */
  const advancedRef = useRef<string | null>(null);

  const advance = useCallback(
    (key: string, nextIndex: number, fadeMs: number, dueFileMs?: number) => {
      if (advancedRef.current === key) return;
      advancedRef.current = key;
      setError(null);
      run(async () => {
        const now = liveRef.current;
        // A jump got there first.
        if (!ownerRef.current || (now && `${now.deck}:${now.index}` !== key)) return;
        if (dueFileMs !== undefined) {
          // A timed transition: make sure the live deck really is near that point, so a
          // stale position can never cut a song short.
          const st = stateRef.current;
          const liveInput = st.names[st.twoDecks ? (now?.deck ?? 'A') : 'A'];
          const res = await mediaState(getObs(), liveInput);
          if (res.mediaState === OBS_PLAYING && (res.mediaCursor ?? 0) < dueFileMs - TRANSITION_EARLY_MS) {
            advancedRef.current = null;
            pollNowRef.current();
            return;
          }
        }
        await startAt(nextIndex, 0, fadeMs, true);
      }).catch((err: unknown) => setError(err instanceof Error ? err.message : "Couldn't start the next song"));
    },
    [run, startAt, getObs],
  );

  // Fires crossfades and cold starts on time, from the live deck's cursor.
  useEffect(() => {
    if (!drive || !driving || !media || media.state !== 'playing' || wait || !cues) return;
    // `media` is from before the last swap: wait for the live deck's own position.
    if (mediaKey !== `${liveName}:${liveIndex}`) return;
    const cue = cues[liveIndex];
    const after = cues[liveIndex + 1];
    if (!cue?.file || !after) return;
    const t = effectiveTransition(cue, twoDecks);
    let at: number;
    let fadeMs = 0;
    if (t.type === 'crossfade') {
      at = after.startMs;
      fadeMs = fadeLengthMs(cues, liveIndex);
    } else if (t.type === 'cold' && twoDecks) {
      at = cue.startMs + cue.file.durationMs - COLD_LEAD_MS;
    } else {
      return; // Gaps, holds and one-deck cold starts wait for the "ended" event.
    }
    const key = `${liveDeck}:${liveIndex}`;
    // Where in the file the transition is due, checked against OBS before it runs.
    const dueFileMs = at - cue.startMs;
    return workerTimeout(() => advance(key, liveIndex + 1, fadeMs, dueFileMs), Math.max(0, at - mediaCursorNow(media)));
  }, [drive, driving, media, mediaKey, liveName, wait, cues, liveIndex, liveDeck, twoDecks, advance]);

  // A song ended: start the next as its transition says.
  useEffect(() => {
    const obs = obsRef.current;
    if (!drive || !connected || !obs || !active) return;
    const socket = obs;
    const onEnded = ({ inputName }: { inputName: string }) => {
      if (!ownerRef.current) return;
      const st = stateRef.current;
      const liveId = st.twoDecks ? (liveRef.current?.deck ?? 'A') : 'A';
      if (inputName !== st.names[liveId]) return; // The idle deck finishing doesn't matter.
      pollNowRef.current();
      const i = st.liveIndex;
      const cue = st.cues[i];
      if (!cue || i + 1 >= st.cues.length) return;
      const key = `${liveId}:${i}`;
      if (advancedRef.current === key) return;
      const t = effectiveTransition(cue, st.twoDecks);
      if (t.type === 'hold') {
        setWait({ kind: 'hold', nextIndex: i + 1 });
      } else if (t.type === 'gap' && t.ms > 0) {
        setWait({ kind: 'gap', until: Date.now() + t.ms, nextIndex: i + 1 });
        gapCancelRef.current = workerTimeout(() => {
          waitRef.current = null;
          setWaitState(null);
          advance(key, i + 1, 0);
        }, t.ms);
      } else {
        // A cold start (one deck), a zero gap, or a timer that didn't fire in time.
        advance(key, i + 1, 0);
      }
    };
    socket.on('MediaInputPlaybackEnded', onEnded);
    return () => {
      socket.off('MediaInputPlaybackEnded', onEnded);
    };
  }, [obsRef, drive, connected, active, advance, setWait]);

  // Keeps the next song preloaded on the idle deck.
  useEffect(() => {
    if (!drive || !driving || !twoDecks || liveIndex < 0 || !cues) return;
    const index = liveIndex + 1;
    const file = cues[index]?.file;
    if (!file) return;
    const idle = otherDeck(liveDeck);
    const pre = preloadRef.current;
    if (pre && pre.deck === idle && pre.index === index && pre.offsetMs === 0 && samePath(pre.path, file.path)) return;
    run(async () => {
      // Re-checked after the queue: a jump or a fade may have moved things on.
      const now = liveRef.current;
      if (!ownerRef.current || !now || now.deck === idle || now.index + 1 !== index) return;
      const again = preloadRef.current;
      if (again && again.deck === idle && again.index === index && samePath(again.path, file.path)) return;
      await preload(idle, index, 0);
    }).catch((err: unknown) => setError(err instanceof Error ? err.message : "Couldn't preload the next song"));
  }, [drive, driving, twoDecks, liveIndex, liveDeck, cues, preloadTick, run, preload]);

  // ── Commands (the panel's buttons and helpers' commands) ───────────────────
  const mediaActionCmd = useCallback(
    async (action: MediaAction) => {
      await takeOver();
      const obs = getObs();
      const st = stateRef.current;
      const liveId = st.twoDecks ? (liveRef.current?.deck ?? 'A') : 'A';
      const liveInput = st.names[liveId];
      const w = waitRef.current;
      setError(null);
      switch (action) {
        case 'play': {
          if (w) {
            setWait(null);
            advancedRef.current = null;
            return run(() => startAt(w.nextIndex, 0, 0, true));
          }
          if (st.liveIndex < 0) return run(() => startAt(0, 0, 0, true));
          const { mediaState: state } = await mediaState(obs, liveInput);
          if (state === OBS_ENDED) {
            // Ended with nothing waiting: the next song, or the last one again.
            const next = Math.min(st.liveIndex + 1, st.cues.length - 1);
            return run(() => startAt(next, 0, 0, true));
          }
          await deckAction(obs, liveInput, 'play');
          break;
        }
        case 'pause':
          if (w?.kind === 'gap') {
            setWait({ kind: 'hold', nextIndex: w.nextIndex });
            return;
          }
          abortFade();
          await run(async () => {
            const now = stateRef.current.names[liveRef.current?.deck ?? 'A'];
            await deckAction(obs, st.twoDecks ? now : liveInput, 'pause');
          });
          break;
        case 'stop':
          setWait(null);
          abortFade();
          await run(async () => {
            for (const deck of ['A', 'B'] as const) {
              const name = st.names[deck];
              if (!name) continue;
              await deckAction(obs, name, 'stop');
              if (st.twoDecks && deck !== (liveRef.current?.deck ?? 'A')) await setMuted(obs, name, true);
            }
            preloadRef.current = null;
            bumpPreload((n) => n + 1);
          });
          break;
        case 'restart':
          setWait(null);
          abortFade();
          return run(() => startAt(0, 0, 0, true));
      }
      pollNowRef.current();
    },
    [takeOver, getObs, setWait, run, startAt],
  );

  const seekMediaCmd = useCallback(
    async (ms: number) => {
      await takeOver();
      const obs = getObs();
      const st = stateRef.current;
      const pos = playlistPosition(st.cues, ms);
      if (!pos) throw new Error('The playlist is empty');
      const liveId = st.twoDecks ? (liveRef.current?.deck ?? 'A') : 'A';
      const liveInput = st.names[liveId];
      const { mediaState: state } = await mediaState(obs, liveInput);
      const w = waitRef.current;
      const running = (state === OBS_PLAYING || state === OBS_PAUSED) && !w && !fadingRef.current;
      setError(null);
      if (pos.index === st.liveIndex && running) {
        await obs.call('SetMediaInputCursor', { inputName: liveInput, mediaCursor: Math.round(pos.offsetMs) });
        pollNowRef.current();
        return;
      }
      // While a song plays, blend into the target; paused stays paused; from a gap,
      // a break or a stop, the target just starts.
      const playing = state === OBS_PLAYING && !w;
      setWait(null);
      advancedRef.current = null;
      abortFade();
      return run(() => startAt(pos.index, pos.offsetMs, playing && st.twoDecks ? JUMP_FADE_MS : 0, state !== OBS_PAUSED || w !== null));
    },
    [takeOver, getObs, setWait, run, startAt],
  );

  const nudgeMediaCmd = useCallback(
    async (offsetMs: number) => {
      const current = mediaRef.current;
      if (!current) throw new Error('Nothing is playing');
      const last = Math.max(0, stateRef.current.totalMs - 1);
      await seekMediaCmd(Math.min(Math.max(0, mediaCursorNow(current) + offsetMs), last));
    },
    [seekMediaCmd],
  );

  const checkDecks = useCallback(async () => {
    const obs = getObs();
    const { names: n } = stateRef.current;
    const checks: DeckCheck[] = [];
    for (const deck of ['A', 'B'] as const) if (n[deck]) checks.push(await checkDeck(obs, deck, n[deck]));
    return checks;
  }, [getObs]);

  const fixDecks = useCallback(async () => {
    const obs = getObs();
    const { names: n } = stateRef.current;
    for (const deck of ['A', 'B'] as const) if (n[deck]) await fixDeck(obs, n[deck]);
    await run(() => reset(null));
  }, [getObs, run, reset]);

  return {
    active,
    media: active ? media : null,
    mediaError: active ? mediaError : null,
    loadedFile: files[liveDeck],
    error,
    wait,
    driving,
    mediaAction: mediaActionCmd,
    seekMedia: seekMediaCmd,
    nudgeMedia: nudgeMediaCmd,
    checkDecks,
    fixDecks,
  };
}
