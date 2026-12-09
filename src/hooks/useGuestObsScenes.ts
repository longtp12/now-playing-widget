import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import OBSWebSocket, { OBSWebSocketError } from 'obs-websocket-js';
import { currentCueIndex, DEFAULT_OBS_PORT, type ObsConnection } from '../lib/cueSheet';
import { songKey } from '../lib/rediscoverIO';
import { mediaCursorNow, toSceneNames, type MediaStatus, type ObsStatus } from './useObs';
import type { Cue } from '../types/cue';

/**
 * A helper's own OBS, on the helper's own computer (e.g. a collab partner streaming the
 * same show). Their panel connects to it directly and switches its scenes as the
 * streamer's show moves from song to song. The streamer's OBS is never touched from here.
 */

const RETRY_MS = 3_000;
/** obs-websocket close code for a wrong or missing password. */
const AUTH_FAILED_CLOSE_CODE = 4009;

const CONN_STORAGE_KEY = 'cueControl.guestObs';
const SCENES_STORAGE_KEY = 'cueControl.guestScenes';
const AUTO_STORAGE_KEY = 'cueControl.guestAutoScene';

/** `off`: the helper hasn't connected an OBS of their own. */
export type GuestObsStatus = 'off' | ObsStatus;

export interface GuestObsScenes {
  status: GuestObsStatus;
  error: string | null;
  /** Last saved connection settings, kept after disconnecting so the form starts filled in. */
  conn: ObsConnection;
  connect: (conn: ObsConnection) => void;
  disconnect: () => void;
  /** Scene names in the helper's OBS, top to bottom as in its Scenes panel. */
  scenes: string[];
  studioMode: boolean;
  /** Switch the helper's OBS scenes as the show reaches each song. */
  autoSwitch: boolean;
  setAutoSwitch: (on: boolean) => void;
  /** The helper's scene for `cues[index]`, or null to leave their scene alone. */
  sceneFor: (cues: readonly Cue[], index: number) => string | null;
  setSceneFor: (cues: readonly Cue[], index: number, scene: string | null) => void;
  /** Why the last switch failed, or null. */
  switchError: string | null;
}

/**
 * Songs are matched by title and artist, so a helper's picks survive the streamer
 * reordering or re-importing the set list. Blanks have no song, so they go by which
 * blank they are (1st, 2nd…).
 */
export function guestSceneKey(cues: readonly Cue[], index: number): string {
  const cue = cues[index];
  if (!cue.blank) return songKey(cue.title, cue.artist);
  return `blank#${cues.slice(0, index).filter((c) => c.blank).length}`;
}

function readJson(key: string): unknown {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as unknown) : null;
  } catch {
    return null;
  }
}

function writeJson(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Not remembering it is fine.
  }
}

interface StoredConn extends ObsConnection {
  on: boolean;
}

function loadConn(): StoredConn {
  const raw = readJson(CONN_STORAGE_KEY) as Partial<StoredConn> | null;
  return {
    port: typeof raw?.port === 'number' ? raw.port : DEFAULT_OBS_PORT,
    password: typeof raw?.password === 'string' ? raw.password : '',
    on: raw?.on === true,
  };
}

function loadSceneMap(): Record<string, string> {
  const raw = readJson(SCENES_STORAGE_KEY);
  if (typeof raw !== 'object' || raw === null) return {};
  return Object.fromEntries(
    Object.entries(raw as Record<string, unknown>).filter((e): e is [string, string] => typeof e[1] === 'string'),
  );
}

function describeError(err: unknown, port: number): string {
  if (err instanceof OBSWebSocketError && err.code === AUTH_FAILED_CLOSE_CODE) {
    return 'Your OBS rejected the WebSocket password.';
  }
  return `Can't reach your OBS on port ${port}. In OBS open Tools → WebSocket Server Settings and enable the server.`;
}

/**
 * Connects to the helper's own OBS and, with `autoSwitch` on, switches it to the helper's
 * scene for each song as the streamer's show (`media` + `cues`, relayed from the
 * streamer's panel) reaches it.
 */
export function useGuestObsScenes(media: MediaStatus | null, cues: readonly Cue[]): GuestObsScenes {
  const [stored, setStored] = useState<StoredConn>(loadConn);
  const { port, password, on } = stored;
  const obsRef = useRef<OBSWebSocket | null>(null);
  const [obsStatus, setObsStatus] = useState<ObsStatus>('connecting');
  const [error, setError] = useState<string | null>(null);
  const [scenes, setScenes] = useState<string[]>([]);
  const [programScene, setProgramScene] = useState<string | null>(null);
  const [studioMode, setStudioMode] = useState(false);

  // ── Connection + scene list ──
  useEffect(() => {
    if (!on) return;
    const obs = new OBSWebSocket();
    obsRef.current = obs;
    setObsStatus('connecting');
    setError(null);
    let cancelled = false;
    let isOpen = false;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;

    async function loadScenes() {
      try {
        const res = await obs.call('GetSceneList');
        if (cancelled) return;
        setScenes(toSceneNames(res.scenes));
        setProgramScene(res.currentProgramSceneName || null);
      } catch (err) {
        console.error('[useGuestObsScenes] listing scenes failed:', err);
      }
    }
    async function loadStudioMode() {
      try {
        const { studioModeEnabled } = await obs.call('GetStudioModeEnabled');
        if (!cancelled) setStudioMode(studioModeEnabled);
      } catch (err) {
        console.error('[useGuestObsScenes] reading Studio Mode failed:', err);
      }
    }

    function scheduleRetry() {
      clearTimeout(retryTimer);
      retryTimer = setTimeout(() => void connect(), RETRY_MS);
    }

    async function connect() {
      if (cancelled) return;
      try {
        await obs.connect(`ws://127.0.0.1:${port}`, password || undefined);
        if (cancelled) return;
        isOpen = true;
        setObsStatus('connected');
        setError(null);
        await Promise.all([loadScenes(), loadStudioMode()]);
      } catch (err) {
        if (cancelled) return;
        setObsStatus('error');
        setError(describeError(err, port));
        scheduleRetry();
      }
    }

    obs.on('ConnectionClosed', () => {
      if (cancelled || !isOpen) return;
      isOpen = false;
      setObsStatus('error');
      setError(describeError(null, port));
      scheduleRetry();
    });
    const reload = () => void loadScenes();
    obs.on('SceneCreated', reload);
    obs.on('SceneRemoved', reload);
    obs.on('SceneNameChanged', reload);
    obs.on('SceneListChanged', ({ scenes: list }) => setScenes(toSceneNames(list)));
    obs.on('CurrentProgramSceneChanged', ({ sceneName }) => setProgramScene(sceneName));
    obs.on('StudioModeStateChanged', ({ studioModeEnabled }) => setStudioMode(studioModeEnabled));

    void connect();

    return () => {
      cancelled = true;
      clearTimeout(retryTimer);
      obs.removeAllListeners();
      void obs.disconnect();
      if (obsRef.current === obs) obsRef.current = null;
      setScenes([]);
      setProgramScene(null);
      setStudioMode(false);
    };
  }, [on, port, password]);

  const connect = useCallback((conn: ObsConnection) => {
    const next = { ...conn, on: true };
    writeJson(CONN_STORAGE_KEY, next);
    setStored(next);
  }, []);
  const disconnect = useCallback(() => {
    setStored((prev) => {
      const next = { ...prev, on: false };
      writeJson(CONN_STORAGE_KEY, next);
      return next;
    });
  }, []);

  const switchScene = useCallback(async (sceneName: string) => {
    const obs = obsRef.current;
    if (!obs) throw new Error('Not connected to your OBS');
    // Asked fresh each time: Studio Mode can be toggled in OBS between songs.
    const { studioModeEnabled } = await obs.call('GetStudioModeEnabled');
    if (studioModeEnabled) {
      await obs.call('SetCurrentPreviewScene', { sceneName });
      await obs.call('TriggerStudioModeTransition');
    } else {
      await obs.call('SetCurrentProgramScene', { sceneName });
    }
  }, []);

  // ── The helper's scene per song ──
  const [sceneMap, setSceneMap] = useState<Record<string, string>>(loadSceneMap);
  const sceneFor = useCallback(
    (list: readonly Cue[], index: number) => (list[index] ? (sceneMap[guestSceneKey(list, index)] ?? null) : null),
    [sceneMap],
  );
  const setSceneFor = useCallback((list: readonly Cue[], index: number, scene: string | null) => {
    if (!list[index]) return;
    const key = guestSceneKey(list, index);
    setSceneMap((prev) => {
      const { [key]: _old, ...rest } = prev;
      const next = scene ? { ...rest, [key]: scene } : rest;
      writeJson(SCENES_STORAGE_KEY, next);
      return next;
    });
  }, []);

  const [autoSwitch, setAutoSwitchState] = useState(() => readJson(AUTO_STORAGE_KEY) === true);
  const setAutoSwitch = useCallback((value: boolean) => {
    setAutoSwitchState(value);
    writeJson(AUTO_STORAGE_KEY, value);
  }, []);

  // ── Switching as the show moves ──
  // Re-render exactly when playback crosses into the next cue.
  const [, onBoundary] = useReducer((n: number) => n + 1, 0);
  const mediaState = media?.state ?? null;
  const cueIndex = media && media.state !== 'stopped' ? currentCueIndex(cues, mediaCursorNow(media)) : -1;
  useEffect(() => {
    if (media?.state !== 'playing') return;
    const next = cues[cueIndex + 1];
    if (!next) return;
    const id = setTimeout(onBoundary, Math.max(0, next.startMs - mediaCursorNow(media)) + 20);
    return () => clearTimeout(id);
  }, [media, cues, cueIndex]);

  const status: GuestObsStatus = on ? obsStatus : 'off';
  const armed = autoSwitch && status === 'connected';
  const liveScene = cueIndex >= 0 ? sceneFor(cues, cueIndex) : null;
  /**
   * The cue + scene as last handled, like the streamer's own switching: a switch happens on
   * entering a song, picking a different scene for the playing song, or arming switching.
   * Changing the scene by hand in OBS doesn't change it, so a manual switch isn't undone.
   */
  const liveKey = cueIndex >= 0 ? `${armed ? 1 : 0}:${cueIndex}:${liveScene ?? ''}` : null;
  const handledRef = useRef<string | null>(null);
  const [switchError, setSwitchError] = useState<string | null>(null);
  useEffect(() => {
    if (mediaState === 'stopped') {
      handledRef.current = null;
      return;
    }
    // Paused, or the streamer's panel is offline: keep the handled cue.
    if (mediaState !== 'playing' || liveKey === null || handledRef.current === liveKey) return;
    handledRef.current = liveKey;
    if (!armed || !liveScene || liveScene === programScene) return;
    setSwitchError(null);
    switchScene(liveScene).catch((err: unknown) => {
      setSwitchError(`Scene "${liveScene}": ${err instanceof Error ? err.message : 'your OBS rejected the switch'}`);
    });
  }, [mediaState, liveKey, liveScene, armed, programScene, switchScene]);

  return {
    status,
    error: on ? error : null,
    conn: { port, password },
    connect,
    disconnect,
    scenes,
    studioMode,
    autoSwitch,
    setAutoSwitch,
    sceneFor,
    setSceneFor,
    switchError,
  };
}
