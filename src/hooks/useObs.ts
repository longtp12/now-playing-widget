import { useCallback, useEffect, useRef, useState } from 'react';
import OBSWebSocket, { OBSWebSocketError } from 'obs-websocket-js';
import { isPlaylistShow, toCueShow, type ObsConnection } from '../lib/cueSheet';
import { usePlaylistPlayer, type PlaylistPlayer, type PlaylistWait } from './usePlaylistPlayer';
import { toCueRoom, type CueRoom } from '../lib/cueRemote';
import { toCueSubtitles } from '../lib/subtitles';
import { setPersistentData } from '../lib/obsPersistentData';
import type { CueShow } from '../types/cue';
import type { CueSubtitles } from '../types/subtitles';

const RETRY_MS = 3_000;
const MEDIA_POLL_MS = 500;
/** Only push a new media baseline when OBS's cursor disagrees with ours by more than this. */
const DRIFT_MS = 300;

const SHOW_REALM = 'OBS_WEBSOCKET_DATA_REALM_GLOBAL';
const SHOW_SLOT = 'now-playing-widget.cueShow';
/** BroadcastCustomEvent type that tells every open overlay to re-read the show. */
const SHOW_CHANGED_EVENT = 'now-playing-widget/cue-show-changed';
/** The remote-helper invite, shared by every control panel open on this OBS. */
const ROOM_SLOT = 'now-playing-widget.cueRoom';
const ROOM_CHANGED_EVENT = 'now-playing-widget/cue-room-changed';
/** Subtitles for /cue/subtitles; a slot of their own so the other overlays never load them. */
const SUBTITLES_SLOT = 'now-playing-widget.cueSubtitles';
const SUBTITLES_CHANGED_EVENT = 'now-playing-widget/cue-subtitles-changed';

/** How often the streamer's panel checks that OBS still has the show, invite and subtitles. */
const HEAL_INTERVAL_MS = 5_000;
/** A slot that reads back missing is read once more after this, in case the file was mid-write. */
const HEAL_RECHECK_MS = 750;

/** Input kinds that report a playback cursor: Media Source and VLC Video Source. */
const MEDIA_INPUT_KINDS = new Set(['ffmpeg_source', 'vlc_source']);

/** How long a seek on a stopped video waits for OBS to start playing it first. */
const START_TIMEOUT_MS = 3_000;

const MEDIA_ACTIONS = {
  play: 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_PLAY',
  pause: 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_PAUSE',
  stop: 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_STOP',
  restart: 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_RESTART',
} as const;

export type MediaAction = keyof typeof MEDIA_ACTIONS;

/** obs-websocket close code for a wrong or missing password. */
const AUTH_FAILED_CLOSE_CODE = 4009;

export type ObsStatus = 'connecting' | 'connected' | 'error';
export type MediaState = 'playing' | 'paused' | 'stopped';

export interface MediaStatus {
  state: MediaState;
  /** Cursor OBS reported at local time `at`; tick forward from there while playing. */
  cursorMs: number;
  durationMs: number | null;
  at: number;
  /**
   * Playlist shows: where the live deck's song stops on the timeline (its file's end, or
   * the next song's start). The cursor never ticks past it, so the overlays don't run into
   * the next song before the deck switch.
   */
  limitMs?: number;
  /** Playlist shows: the live song played to its end and the next one hasn't started. */
  ended?: boolean;
}

export interface MediaInput {
  name: string;
  kind: string;
}

export interface UseObsOptions {
  /** Also track the scene list, Program scene and Studio Mode. Only the control panel needs these. */
  scenes?: boolean;
  /** Called when a scene is renamed in OBS, so cues pointing at the old name can follow it. */
  onSceneRenamed?: (oldName: string, newName: string) => void;
  /** Also read the remote-helper invite stored in OBS. Only the control panel needs it. */
  room?: boolean;
  /** Also read the subtitles stored in OBS. Only the subtitle overlay and the control panel need them. */
  subtitles?: boolean;
  /** How often to ask OBS for the video position (default 500 ms). */
  mediaPollMs?: number;
  /** Only re-baseline the cursor when OBS disagrees with our extrapolation by more than this (default 300 ms). */
  driftMs?: number;
  /**
   * Playlist shows: this page can play the songs in the browser (once its audio is armed)
   * and run transitions and jumps. Only the streamer's control panel sets this; overlays
   * only follow.
   */
  drivePlaylist?: boolean;
  /**
   * Put back the show, invite and subtitles if OBS loses them. obs-websocket can drop slots
   * when another page's write overlaps one of this page's (see `setPersistentData`). Only
   * the streamer's control panel sets this: it is the one that saved them.
   */
  heal?: boolean;
}

export interface UseObsResult {
  status: ObsStatus;
  /** Why the connection is down, in words the person running the show can act on. */
  error: string | null;
  /** Why the show's video source can't be read (e.g. no input by that name). */
  mediaError: string | null;
  media: MediaStatus | null;
  show: CueShow | null;
  /** False until the show has been read from OBS at least once. */
  showLoaded: boolean;
  /** Stores the show in OBS and tells every open overlay to reload it. */
  saveShow: (show: CueShow | null) => Promise<void>;
  /** Media Source / VLC Video Source inputs in the current OBS scene collection. */
  listMediaInputs: () => Promise<MediaInput[]>;
  /** Play / pause / stop / restart the show video. */
  mediaAction: (action: MediaAction) => Promise<void>;
  /** Moves the show video to `ms`, starting it first if it is stopped (OBS ignores seeks then). */
  seekMedia: (ms: number) => Promise<void>;
  /** Moves the show video by `offsetMs` (negative goes back). */
  nudgeMedia: (offsetMs: number) => Promise<void>;
  /** Scene names, top to bottom as in the OBS Scenes panel. Empty unless `scenes` is enabled. */
  scenes: string[];
  /** The scene on Program now, or null when unknown. */
  programScene: string | null;
  studioMode: boolean;
  /**
   * Switches to `sceneName`. In Studio Mode it goes to Preview and then transitions,
   * like clicking Transition in OBS; otherwise it goes straight to Program.
   */
  switchScene: (sceneName: string) => Promise<void>;
  /** The remote-helper invite, or null. Always null unless the `room` option is set. */
  room: CueRoom | null;
  /** Stores (or with null, deletes) the invite and tells every open control panel. */
  saveRoom: (room: CueRoom | null) => Promise<void>;
  /** The stored subtitles, or null. Always null unless the `subtitles` option is set. */
  subtitles: CueSubtitles | null;
  /** Stores (or with null, deletes) the subtitles and tells every open subtitle overlay. */
  saveSubtitles: (subtitles: CueSubtitles | null) => Promise<void>;
  /** Playlist shows: why the last automatic step (loading a song, a transition) failed, or null. */
  playlistError: string | null;
  /** Playlist shows: a gap counting down or a break waiting for Play. */
  playlistWait: PlaylistWait | null;
  /** Playlist shows: this page plays the audio right now. */
  drivingPlaylist: boolean;
  /** Playlist shows: the in-browser player (audio switch, music folder, volume, sample rate). */
  playlistPlayer: PlaylistPlayer;
}

/** What the cue control panel needs, whether it talks to OBS itself or through the streamer's panel. */
export type CueSource = Pick<
  UseObsResult,
  | 'status'
  | 'error'
  | 'mediaError'
  | 'media'
  | 'show'
  | 'showLoaded'
  | 'saveShow'
  | 'mediaAction'
  | 'seekMedia'
  | 'nudgeMedia'
  | 'scenes'
  | 'programScene'
  | 'studioMode'
  | 'switchScene'
>;

/** Where the cursor is now, given the last baseline. */
export function mediaCursorNow(media: MediaStatus, now: number = Date.now()): number {
  const cursor = media.state === 'playing' ? media.cursorMs + (now - media.at) : media.cursorMs;
  return media.limitMs === undefined ? cursor : Math.min(cursor, media.limitMs);
}

function toMediaState(obsState: string): MediaState {
  if (obsState === 'OBS_MEDIA_STATE_PLAYING') return 'playing';
  if (obsState === 'OBS_MEDIA_STATE_PAUSED') return 'paused';
  return 'stopped';
}

/** GetSceneList's scenes are indexed bottom-up; the OBS Scenes panel lists them top-down. */
export function toSceneNames(scenes: ReadonlyArray<Record<string, unknown>>): string[] {
  return scenes
    .map((s) => ({ name: typeof s.sceneName === 'string' ? s.sceneName : '', index: Number(s.sceneIndex) || 0 }))
    .filter((s) => s.name)
    .sort((a, b) => b.index - a.index)
    .map((s) => s.name);
}

function describeConnectError(err: unknown, port: number): string {
  if (err instanceof OBSWebSocketError && err.code === AUTH_FAILED_CLOSE_CODE) {
    return 'OBS rejected the WebSocket password — check obsPassword in the URL.';
  }
  return `Can't reach OBS on port ${port}. In OBS open Tools → WebSocket Server Settings and enable the server.`;
}

/**
 * One connection to the local OBS WebSocket server (OBS 28+). OBS is the only backend
 * cue mode needs: it plays the show video, reports the playback cursor, and stores the
 * cue show as persistent data shared by the control panel and every overlay.
 */
export function useObs(
  { port, password }: ObsConnection,
  {
    scenes: trackScenes = false,
    onSceneRenamed,
    room: trackRoom = false,
    subtitles: trackSubtitles = false,
    mediaPollMs = MEDIA_POLL_MS,
    driftMs = DRIFT_MS,
    drivePlaylist = false,
    heal = false,
  }: UseObsOptions = {},
): UseObsResult {
  const obsRef = useRef<OBSWebSocket | null>(null);
  const [status, setStatus] = useState<ObsStatus>('connecting');
  const [error, setError] = useState<string | null>(null);
  const [show, setShow] = useState<CueShow | null>(null);
  const [showLoaded, setShowLoaded] = useState(false);
  const [room, setRoom] = useState<CueRoom | null>(null);
  const [subtitles, setSubtitles] = useState<CueSubtitles | null>(null);
  const [media, setMedia] = useState<MediaStatus | null>(null);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const mediaRef = useRef<MediaStatus | null>(null);
  /** Polls the media status right away, so the panel reflects a command without waiting a tick. */
  const pollNowRef = useRef<() => void>(() => {});

  // What this page holds, for restoring a slot OBS lost (`heal`).
  const heldRef = useRef({ show, room, subtitles });
  useEffect(() => {
    heldRef.current = { show, room, subtitles };
  }, [show, room, subtitles]);

  // ── Connection + show data ─────────────────────────────────────────────────
  useEffect(() => {
    const obs = new OBSWebSocket();
    obsRef.current = obs;
    setStatus('connecting');
    let cancelled = false;
    let isOpen = false;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;

    async function loadShow() {
      try {
        const { slotValue } = await obs.call('GetPersistentData', { realm: SHOW_REALM, slotName: SHOW_SLOT });
        if (cancelled) return;
        setShowLoaded(true);
        if (keepHeld(slotValue, heldRef.current.show)) return;
        setShow(toCueShow(slotValue));
      } catch (err) {
        console.error('[useObs] reading the cue show failed:', err);
      }
    }

    async function loadRoom() {
      if (!trackRoom) return;
      try {
        const { slotValue } = await obs.call('GetPersistentData', { realm: SHOW_REALM, slotName: ROOM_SLOT });
        if (!cancelled && !keepHeld(slotValue, heldRef.current.room)) setRoom(toCueRoom(slotValue));
      } catch (err) {
        console.error('[useObs] reading the remote invite failed:', err);
      }
    }

    async function loadSubtitles() {
      if (!trackSubtitles) return;
      try {
        const { slotValue } = await obs.call('GetPersistentData', { realm: SHOW_REALM, slotName: SUBTITLES_SLOT });
        if (!cancelled && !keepHeld(slotValue, heldRef.current.subtitles)) setSubtitles(toCueSubtitles(slotValue));
      } catch (err) {
        console.error('[useObs] reading the subtitles failed:', err);
      }
    }

    /**
     * A slot that is missing (not `{}`, which is how a removal is saved) while this page holds
     * a value was lost by OBS, not removed: keep ours and put it back instead of dropping it.
     */
    function keepHeld(slotValue: unknown, held: unknown): boolean {
      if (!heal || slotValue != null || held === null) return false;
      void healSlots();
      return true;
    }

    let healing = false;
    async function slotMissing(slotName: string): Promise<boolean> {
      const { slotValue } = await obs.call('GetPersistentData', { realm: SHOW_REALM, slotName });
      return slotValue == null;
    }
    async function healSlots() {
      if (!heal || healing || !isOpen) return;
      healing = true;
      try {
        const slots = [
          { slotName: SHOW_SLOT, what: 'show', type: SHOW_CHANGED_EVENT, held: () => heldRef.current.show },
          ...(trackRoom
            ? [{ slotName: ROOM_SLOT, what: 'invite', type: ROOM_CHANGED_EVENT, held: () => heldRef.current.room }]
            : []),
          ...(trackSubtitles
            ? [{ slotName: SUBTITLES_SLOT, what: 'subtitles', type: SUBTITLES_CHANGED_EVENT, held: () => heldRef.current.subtitles }]
            : []),
        ];
        for (const { slotName, what, type, held } of slots) {
          if (held() === null || !(await slotMissing(slotName))) continue;
          // A read can land while OBS is rewriting the file: only a slot still missing a moment later is lost.
          await new Promise((resolve) => setTimeout(resolve, HEAL_RECHECK_MS));
          const value = held();
          if (cancelled || value === null || !(await slotMissing(slotName))) continue;
          await setPersistentData(obs, SHOW_REALM, slotName, value);
          console.warn(`[useObs] OBS lost the saved ${what}; restored it from this panel.`);
          // Overlays that read the slot while it was missing re-read it.
          await obs.call('BroadcastCustomEvent', { eventData: { type } });
        }
      } catch (err) {
        console.error('[useObs] checking the saved show data failed:', err);
      } finally {
        healing = false;
      }
    }
    const healTimer = heal ? setInterval(() => void healSlots(), HEAL_INTERVAL_MS) : undefined;

    function scheduleRetry() {
      clearTimeout(retryTimer);
      retryTimer = setTimeout(() => void connect(), RETRY_MS);
    }

    // Retries leave the status at 'error' until one succeeds, so an overlay waiting for
    // OBS shows a steady message instead of flickering back to its loading state.
    async function connect() {
      if (cancelled) return;
      try {
        await obs.connect(`ws://127.0.0.1:${port}`, password || undefined);
        if (cancelled) return;
        isOpen = true;
        setStatus('connected');
        setError(null);
        await Promise.all([loadShow(), loadRoom(), loadSubtitles()]);
      } catch (err) {
        if (cancelled) return;
        setStatus('error');
        setError(describeConnectError(err, port));
        scheduleRetry();
      }
    }

    // A failed connect() also emits ConnectionClosed; only an established connection
    // dropping (OBS quit or restarted) needs a retry from here.
    obs.on('ConnectionClosed', () => {
      if (cancelled || !isOpen) return;
      isOpen = false;
      setStatus('error');
      setError(describeConnectError(null, port));
      scheduleRetry();
    });
    // obs-websocket-js types this payload as { eventData }, but at runtime the handler gets
    // the broadcast eventData itself ({ type }). Accept both so a library fix can't break it.
    obs.on('CustomEvent', (payload) => {
      const raw = payload as unknown as { type?: unknown; eventData?: { type?: unknown } } | undefined;
      const type = raw?.type ?? raw?.eventData?.type;
      if (type === SHOW_CHANGED_EVENT) void loadShow();
      if (type === ROOM_CHANGED_EVENT) void loadRoom();
      if (type === SUBTITLES_CHANGED_EVENT) void loadSubtitles();
    });

    void connect();

    return () => {
      cancelled = true;
      clearTimeout(retryTimer);
      clearInterval(healTimer);
      obs.removeAllListeners();
      void obs.disconnect();
      if (obsRef.current === obs) obsRef.current = null;
    };
  }, [port, password, trackRoom, trackSubtitles, heal]);

  // ── Media cursor polling ───────────────────────────────────────────────────
  // Playlist shows play in the browser and publish their own position (usePlaylistPlayer).
  const isPlaylist = isPlaylistShow(show);
  const sourceName = isPlaylist ? '' : (show?.sourceName ?? '');
  useEffect(() => {
    function update(next: MediaStatus | null) {
      mediaRef.current = next;
      setMedia(next);
    }
    if (status !== 'connected' || !sourceName) {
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
        const res = await obs.call('GetMediaInputStatus', { inputName: sourceName });
        if (cancelled) return;
        const now = Date.now();
        const next: MediaStatus = {
          state: toMediaState(res.mediaState),
          cursorMs: res.mediaCursor ?? 0,
          durationMs: res.mediaDuration ?? null,
          at: now,
        };
        const prev = mediaRef.current;
        // Steady playback matches our own extrapolation, so most polls change nothing
        // and the overlays don't re-render; a pause, seek or restart lands at once.
        if (
          !prev ||
          prev.state !== next.state ||
          prev.durationMs !== next.durationMs ||
          Math.abs(mediaCursorNow(prev, now) - next.cursorMs) > driftMs
        ) {
          update(next);
        }
        setMediaError(null);
      } catch (err) {
        if (cancelled) return;
        update(null);
        setMediaError(
          err instanceof OBSWebSocketError && err.message
            ? `OBS source "${sourceName}": ${err.message}`
            : `Can't read OBS source "${sourceName}".`,
        );
      } finally {
        inFlight = false;
      }
    }

    pollNowRef.current = () => void poll();
    void poll();
    const id = setInterval(() => void poll(), mediaPollMs);
    return () => {
      cancelled = true;
      pollNowRef.current = () => {};
      clearInterval(id);
    };
  }, [status, sourceName, mediaPollMs, driftMs]);

  // ── Scenes (control panel only) ────────────────────────────────────────────
  const [scenes, setScenes] = useState<string[]>([]);
  const [programScene, setProgramScene] = useState<string | null>(null);
  const [studioMode, setStudioMode] = useState(false);
  const onSceneRenamedRef = useRef(onSceneRenamed);
  useEffect(() => {
    onSceneRenamedRef.current = onSceneRenamed;
  }, [onSceneRenamed]);

  useEffect(() => {
    const obs = obsRef.current;
    if (!trackScenes || status !== 'connected' || !obs) {
      setScenes([]);
      setProgramScene(null);
      setStudioMode(false);
      return;
    }
    // The connection effect sets obsRef before connecting, so this is the live socket.
    const socket = obs;
    let cancelled = false;

    async function loadScenes() {
      try {
        const res = await socket.call('GetSceneList');
        if (cancelled) return;
        setScenes(toSceneNames(res.scenes));
        setProgramScene(res.currentProgramSceneName || null);
      } catch (err) {
        console.error('[useObs] listing OBS scenes failed:', err);
      }
    }
    async function loadStudioMode() {
      try {
        const { studioModeEnabled } = await socket.call('GetStudioModeEnabled');
        if (!cancelled) setStudioMode(studioModeEnabled);
      } catch (err) {
        console.error('[useObs] reading Studio Mode failed:', err);
      }
    }

    const reload = () => void loadScenes();
    const onList = ({ scenes: list }: { scenes: Record<string, unknown>[] }) => setScenes(toSceneNames(list));
    const onRenamed = ({ oldSceneName, sceneName }: { oldSceneName: string; sceneName: string }) => {
      void loadScenes();
      onSceneRenamedRef.current?.(oldSceneName, sceneName);
    };
    const onProgram = ({ sceneName }: { sceneName: string }) => setProgramScene(sceneName);
    const onStudio = ({ studioModeEnabled }: { studioModeEnabled: boolean }) => setStudioMode(studioModeEnabled);

    socket.on('SceneCreated', reload);
    socket.on('SceneRemoved', reload);
    socket.on('SceneListChanged', onList);
    socket.on('SceneNameChanged', onRenamed);
    socket.on('CurrentProgramSceneChanged', onProgram);
    socket.on('StudioModeStateChanged', onStudio);
    void loadScenes();
    void loadStudioMode();

    return () => {
      cancelled = true;
      socket.off('SceneCreated', reload);
      socket.off('SceneRemoved', reload);
      socket.off('SceneListChanged', onList);
      socket.off('SceneNameChanged', onRenamed);
      socket.off('CurrentProgramSceneChanged', onProgram);
      socket.off('StudioModeStateChanged', onStudio);
    };
  }, [trackScenes, status]);

  const switchScene = useCallback(async (sceneName: string) => {
    const obs = obsRef.current;
    if (!obs) throw new Error('Not connected to OBS');
    // Asked fresh each time: Studio Mode can be toggled in OBS between cues.
    const { studioModeEnabled } = await obs.call('GetStudioModeEnabled');
    if (studioModeEnabled) {
      await obs.call('SetCurrentPreviewScene', { sceneName });
      await obs.call('TriggerStudioModeTransition');
    } else {
      await obs.call('SetCurrentProgramScene', { sceneName });
    }
  }, []);

  const saveShow = useCallback(async (next: CueShow | null) => {
    const obs = obsRef.current;
    if (!obs) throw new Error('Not connected to OBS');
    // OBS rejects a null slotValue as missing; an empty object reads back as "no show".
    await setPersistentData(obs, SHOW_REALM, SHOW_SLOT, next ?? {});
    setShow(next);
    await obs.call('BroadcastCustomEvent', { eventData: { type: SHOW_CHANGED_EVENT } });
  }, []);

  const saveRoom = useCallback(async (next: CueRoom | null) => {
    const obs = obsRef.current;
    if (!obs) throw new Error('Not connected to OBS');
    // OBS rejects a null slotValue as missing; an empty object reads back as "no room".
    await setPersistentData(obs, SHOW_REALM, ROOM_SLOT, next ?? {});
    setRoom(next);
    await obs.call('BroadcastCustomEvent', { eventData: { type: ROOM_CHANGED_EVENT } });
  }, []);

  const saveSubtitles = useCallback(async (next: CueSubtitles | null) => {
    const obs = obsRef.current;
    if (!obs) throw new Error('Not connected to OBS');
    // OBS rejects a null slotValue as missing; an empty object reads back as "no subtitles".
    await setPersistentData(obs, SHOW_REALM, SUBTITLES_SLOT, next ?? {});
    setSubtitles(next);
    await obs.call('BroadcastCustomEvent', { eventData: { type: SUBTITLES_CHANGED_EVENT } });
  }, []);

  const listMediaInputs = useCallback(async (): Promise<MediaInput[]> => {
    const obs = obsRef.current;
    if (!obs) return [];
    const { inputs } = await obs.call('GetInputList');
    return inputs
      .map((input) => ({ name: String(input.inputName), kind: String(input.inputKind) }))
      .filter((input) => MEDIA_INPUT_KINDS.has(input.kind));
  }, []);

  // ── Playlist player ────────────────────────────────────────────────────────
  const playlist = usePlaylistPlayer({
    obsRef,
    status,
    show,
    drive: drivePlaylist,
    saveShow,
  });

  // ── Playback control ───────────────────────────────────────────────────────
  const sourceNameRef = useRef(sourceName);
  useEffect(() => {
    sourceNameRef.current = sourceName;
  }, [sourceName]);

  const connectedSource = useCallback((): { obs: OBSWebSocket; inputName: string } => {
    const obs = obsRef.current;
    const inputName = sourceNameRef.current;
    if (!obs || !inputName) throw new Error('Connect to OBS and pick the show video first');
    return { obs, inputName };
  }, []);

  const singleMediaAction = useCallback(
    async (action: MediaAction) => {
      const { obs, inputName } = connectedSource();
      await obs.call('TriggerMediaInputAction', { inputName, mediaAction: MEDIA_ACTIONS[action] });
      pollNowRef.current();
    },
    [connectedSource],
  );

  const singleSeekMedia = useCallback(
    async (ms: number) => {
      const { obs, inputName } = connectedSource();
      const { mediaState } = await obs.call('GetMediaInputStatus', { inputName });
      const state = toMediaState(mediaState);
      if (state === 'stopped') {
        await obs.call('TriggerMediaInputAction', { inputName, mediaAction: MEDIA_ACTIONS.restart });
        const deadline = Date.now() + START_TIMEOUT_MS;
        for (;;) {
          await new Promise((resolve) => setTimeout(resolve, 100));
          const res = await obs.call('GetMediaInputStatus', { inputName });
          if (toMediaState(res.mediaState) !== 'stopped') break;
          if (Date.now() > deadline) throw new Error('OBS did not start the video');
        }
      }
      await obs.call('SetMediaInputCursor', { inputName, mediaCursor: Math.max(0, Math.round(ms)) });
      pollNowRef.current();
    },
    [connectedSource],
  );

  const singleNudgeMedia = useCallback(
    async (offsetMs: number) => {
      const { obs, inputName } = connectedSource();
      await obs.call('OffsetMediaInputCursor', { inputName, mediaCursorOffset: Math.round(offsetMs) });
      pollNowRef.current();
    },
    [connectedSource],
  );

  const mediaAction = playlist.active ? playlist.mediaAction : singleMediaAction;
  const seekMedia = playlist.active ? playlist.seekMedia : singleSeekMedia;
  const nudgeMedia = playlist.active ? playlist.nudgeMedia : singleNudgeMedia;

  return {
    status,
    error,
    mediaError: playlist.active ? null : mediaError,
    media: playlist.active ? playlist.media : media,
    show,
    showLoaded,
    saveShow,
    listMediaInputs,
    mediaAction,
    seekMedia,
    nudgeMedia,
    scenes,
    programScene,
    studioMode,
    switchScene,
    room,
    saveRoom,
    subtitles,
    saveSubtitles,
    playlistError: playlist.error,
    playlistWait: playlist.wait,
    drivingPlaylist: playlist.driving,
    playlistPlayer: playlist,
  };
}
