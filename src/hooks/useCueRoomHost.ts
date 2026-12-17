import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { supabase, supabaseConfigured } from '../lib/supabaseClient';
import { isPlaylistShow, samePath, toCueShow, withPlaylistTimes } from '../lib/cueSheet';
import { isEmbeddedArt } from '../lib/coverArt';
import { toCueSubtitles, toSubtitleStyle } from '../lib/subtitles';
import { decodeTransfer, encodeTransfer, hashString, TransferAssembler } from '../lib/cueRemoteTransfer';
import {
  HEARTBEAT_MS,
  MAX_NUDGE_MS,
  MAX_REMOTE_CUES,
  MAX_REMOTE_SUBTITLE_EVENTS,
  MAX_REMOTE_SUBTITLE_TRACKS,
  MAX_SUBTITLE_OFFSET_MS,
  ROOM_EVENTS,
  UPLOAD_WAIT_MS,
  channelName,
  describeCommand,
  isMediaAction,
  newClientId,
  newRoomId,
  type CueActivity,
  type CueRoom,
  type RemoteAck,
  type RemoteCommand,
  type RemoteCommandBody,
  type RemoteResult,
  type RemoteState,
  type SubtitlesLines,
  type SubtitlesMeta,
} from '../lib/cueRemote';
import type { CueShow } from '../types/cue';
import type { CueSubtitles } from '../types/subtitles';
import type { CueSource, UseObsResult } from './useObs';

/** Name shown in the activity line for actions taken on the streamer's own panel. */
const HOST_NAME = 'Streamer';

export type RoomChannelStatus = 'off' | 'connecting' | 'live' | 'error';

interface PresenceMeta {
  role?: 'host' | 'helper';
  name?: string;
  joinedAt?: number;
}

export interface UseCueRoomHostResult {
  /** The invite, while it hasn't expired. */
  room: CueRoom | null;
  channelStatus: RoomChannelStatus;
  /** Names of the helpers connected right now. */
  helpers: string[];
  activity: CueActivity | null;
  createRoom: (hours: number) => Promise<void>;
  revokeRoom: () => Promise<void>;
  /** The OBS source with each action logged in the activity line, for the streamer's own panel. */
  source: CueSource;
  /** Turns scene switching on/off from the streamer's panel, logged like a helper's toggle. */
  changeAutoScene: (on: boolean) => void;
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : 'OBS rejected the command';
}

/** Uploads whose last chunk is in, waiting for their `saveSubtitles` command. */
const MAX_FINISHED_UPLOADS = 4;

/** Checks subtitles a helper sent before they go into OBS. */
function validateRemoteSubtitles(value: unknown): CueSubtitles {
  const parsed = toCueSubtitles(value);
  if (!parsed) throw new Error('No readable subtitles in that upload');
  if (parsed.tracks.length > MAX_REMOTE_SUBTITLE_TRACKS) throw new Error(`At most ${MAX_REMOTE_SUBTITLE_TRACKS} subtitle tracks`);
  const events = parsed.tracks.reduce((n, t) => n + t.events.length, 0);
  if (events > MAX_REMOTE_SUBTITLE_EVENTS) throw new Error('Too many subtitle lines');
  if (Math.abs(parsed.offsetMs) > MAX_SUBTITLE_OFFSET_MS) throw new Error('Subtitle offset too large');
  const ids = new Set(parsed.tracks.map((t) => t.id));
  if (ids.size !== parsed.tracks.length || [...ids].some((id) => !/^[\w-]{1,32}$/.test(id))) {
    throw new Error('Subtitle track ids must be short and unique');
  }
  return parsed;
}

/**
 * The show as helpers get it: embedded covers dropped. The state goes out on every
 * playback change, and a few covers would push it past the channel's message size.
 */
function withoutEmbeddedArt(show: CueShow | null): CueShow | null {
  if (!show?.cues.some((c) => isEmbeddedArt(c.artUrl))) return show;
  return { ...show, cues: show.cues.map((c) => (isEmbeddedArt(c.artUrl) ? { ...c, artUrl: null } : c)) };
}

/**
 * A helper's playlist, checked against the one in OBS. A helper can reorder, retitle or
 * drop the streamer's song files and change how songs lead into each other, but can't
 * add a path: their browser can't see the streamer's music folder. Lengths and the folder
 * stay the streamer's, so a helper can't skew the timeline.
 */
function withHostFiles(next: CueShow, current: CueShow | null): CueShow {
  if (!current || !isPlaylistShow(current)) throw new Error('Only the streamer can set up song files');
  const known = current.cues.flatMap((c) => (c.file ? [c.file] : []));
  const cues = next.cues.map((cue) => {
    // A blank with no file is a break: nothing to check.
    if (cue.blank && !cue.file) {
      const { next: _next, ...rest } = cue;
      return rest;
    }
    const file = cue.file && known.find((f) => samePath(f.path, cue.file?.path ?? ''));
    if (!file) throw new Error(`"${cue.title || 'A song'}" points at a file that isn't in the streamer's playlist`);
    // Helpers get no embedded covers (see `withoutEmbeddedArt`): keep the streamer's.
    const cover = cue.artUrl ? null : current.cues.find((c) => c.file && samePath(c.file.path, file.path))?.artUrl;
    return { ...cue, file: { ...file }, ...(isEmbeddedArt(cover) ? { artUrl: cover } : {}) };
  });
  const show: CueShow = { ...next, cues: withPlaylistTimes(cues) };
  if (current.folder) show.folder = current.folder;
  else delete show.folder;
  return show;
}

/**
 * The streamer's side of remote helpers: while an invite is live, joins the room's
 * Supabase broadcast channel, sends this panel's state to helpers and runs their
 * commands against OBS. Commands are limited to cue actions and validated here.
 */
export function useCueRoomHost({
  obs,
  autoScene,
  setAutoScene,
}: {
  obs: UseObsResult;
  autoScene: boolean;
  setAutoScene: (on: boolean) => void;
}): UseCueRoomHostResult {
  const [activity, setActivity] = useState<CueActivity | null>(null);
  const [channelStatus, setChannelStatus] = useState<RoomChannelStatus>('off');
  const [helpers, setHelpers] = useState<string[]>([]);
  const channelRef = useRef<RealtimeChannel | null>(null);
  /** Whether this page is the host that answers. With the OBS dock and a tab both open, only one does. */
  const actingRef = useRef(false);

  // Re-render when the invite expires, so the room closes on time.
  const [, onExpire] = useReducer((n: number) => n + 1, 0);
  const storedRoom = obs.room;
  const room = storedRoom && storedRoom.expiresAt > Date.now() ? storedRoom : null;
  useEffect(() => {
    if (!room) return;
    const id = setTimeout(onExpire, Math.min(room.expiresAt - Date.now() + 50, 2 ** 31 - 1));
    return () => clearTimeout(id);
  }, [room]);

  // Latest values for the channel callbacks, which outlive renders.
  const obsRef = useRef(obs);
  const setAutoSceneRef = useRef(setAutoScene);
  useEffect(() => {
    obsRef.current = obs;
    setAutoSceneRef.current = setAutoScene;
  }, [obs, setAutoScene]);

  // Helpers' subtitle uploads: chunks collect here until the saveSubtitles command picks them up.
  const assemblerRef = useRef(new TransferAssembler());
  const uploadsRef = useRef(new Map<string, string[]>());
  const takeUpload = useCallback(async (id: string): Promise<string[]> => {
    const deadline = Date.now() + UPLOAD_WAIT_MS;
    for (;;) {
      const chunks = uploadsRef.current.get(id);
      if (chunks) {
        uploadsRef.current.delete(id);
        return chunks;
      }
      if (Date.now() > deadline) throw new Error("The subtitles didn't arrive in full. Try again.");
      await new Promise((r) => setTimeout(r, 100));
    }
  }, []);

  /** Runs one command against OBS and logs it. `remote` commands are validated first. */
  const execute = useCallback(async (cmd: RemoteCommandBody, by: string, remote: boolean): Promise<RemoteResult> => {
    const o = obsRef.current;
    let result: RemoteResult;
    switch (cmd.type) {
      case 'mediaAction':
        if (!isMediaAction(cmd.action)) throw new Error('Unknown playback action');
        await o.mediaAction(cmd.action);
        break;
      case 'seek': {
        const duration = o.media?.durationMs ?? null;
        if (!Number.isFinite(cmd.ms) || cmd.ms < 0 || (duration !== null && cmd.ms > duration)) {
          throw new Error('That time is outside the video');
        }
        await o.seekMedia(cmd.ms);
        break;
      }
      case 'nudge':
        if (!Number.isFinite(cmd.offsetMs) || Math.abs(cmd.offsetMs) > MAX_NUDGE_MS) throw new Error('Nudge too large');
        await o.nudgeMedia(cmd.offsetMs);
        break;
      case 'saveShow': {
        let show = cmd.show;
        if (remote) {
          const parsed = toCueShow(cmd.show);
          if (!parsed) throw new Error('Not a valid cue sheet');
          if (parsed.cues.length > MAX_REMOTE_CUES) throw new Error(`At most ${MAX_REMOTE_CUES} songs`);
          // A scene must exist in OBS, or already be on the sheet (shown as "not found").
          const allowed = new Set([...o.scenes, ...(o.show?.cues ?? []).map((c) => c.scene)]);
          const unknown = parsed.cues.find((c) => c.scene !== null && !allowed.has(c.scene));
          if (unknown) throw new Error(`OBS has no scene called "${unknown.scene}"`);
          // The video source must be a Media Source / VLC Video Source in OBS (or left as it is).
          if (parsed.sourceName && parsed.sourceName !== o.show?.sourceName) {
            const inputs = await o.listMediaInputs();
            if (!inputs.some((i) => i.name === parsed.sourceName)) {
              throw new Error(`OBS has no media source called "${parsed.sourceName}"`);
            }
          }
          if (isPlaylistShow(parsed)) show = withHostFiles(parsed, o.show);
          else show = parsed;
        }
        await o.saveShow(show);
        break;
      }
      case 'setAutoScene':
        setAutoSceneRef.current(Boolean(cmd.on));
        break;
      case 'listInputs':
        result = await o.listMediaInputs();
        break;
      case 'saveSubtitles': {
        if (cmd.uploadId === null) {
          await o.saveSubtitles(null);
          break;
        }
        if (typeof cmd.uploadId !== 'string') throw new Error('Unknown upload');
        await o.saveSubtitles(validateRemoteSubtitles(await decodeTransfer(await takeUpload(cmd.uploadId))));
        break;
      }
      case 'updateSubtitles': {
        const current = o.subtitles;
        if (!current) throw new Error('There are no subtitles in OBS to change');
        const next: CueSubtitles = { ...current };
        if (cmd.offsetMs !== undefined) {
          if (!Number.isFinite(cmd.offsetMs) || Math.abs(cmd.offsetMs) > MAX_SUBTITLE_OFFSET_MS) {
            throw new Error('Subtitle offset too large');
          }
          next.offsetMs = cmd.offsetMs;
        }
        if (cmd.style !== undefined) next.style = toSubtitleStyle(cmd.style);
        if (cmd.hiddenStyles !== undefined) {
          if (typeof cmd.hiddenStyles !== 'object' || cmd.hiddenStyles === null) throw new Error('Bad style list');
          const hidden: Record<string, string[]> = {};
          for (const track of current.tracks) {
            const list = (cmd.hiddenStyles as Record<string, unknown>)[track.id];
            if (Array.isArray(list)) hidden[track.id] = list.filter((s): s is string => typeof s === 'string').slice(0, 200);
          }
          next.hiddenStyles = hidden;
        }
        await o.saveSubtitles(next);
        break;
      }
      default:
        throw new Error('Unknown command');
    }
    const text = describeCommand(cmd, obsRef.current.show);
    if (text) setActivity({ by, text, at: Date.now() });
    return result;
  }, [takeUpload]);

  // ── Channel ───────────────────────────────────────────────────────────────
  const roomId = room?.roomId ?? null;
  const sendStateRef = useRef<() => void>(() => {});
  const sendSubtitlesRef = useRef<() => void>(() => {});
  useEffect(() => {
    if (!supabaseConfigured || !roomId || obs.status !== 'connected') {
      setChannelStatus('off');
      setHelpers([]);
      return;
    }
    const clientId = newClientId();
    const joinedAt = Date.now();
    const channel = supabase.channel(channelName(roomId), {
      config: { presence: { key: clientId }, broadcast: { self: false } },
    });
    channelRef.current = channel;
    setChannelStatus('connecting');

    channel.on('presence', { event: 'sync' }, () => {
      const state = channel.presenceState<PresenceMeta>();
      const hosts: { key: string; joinedAt: number }[] = [];
      const names: string[] = [];
      for (const [key, metas] of Object.entries(state)) {
        const meta = metas[0];
        if (meta?.role === 'host') hosts.push({ key, joinedAt: meta.joinedAt ?? 0 });
        else if (meta?.role === 'helper') names.push(meta.name || 'Helper');
      }
      hosts.sort((a, b) => a.joinedAt - b.joinedAt || a.key.localeCompare(b.key));
      const wasActing = actingRef.current;
      actingRef.current = hosts[0]?.key === clientId;
      setHelpers(names.sort());
      if (actingRef.current && !wasActing) {
        sendStateRef.current();
        sendSubtitlesRef.current();
      }
    });
    channel.on('broadcast', { event: ROOM_EVENTS.hello }, () => {
      if (!actingRef.current) return;
      sendStateRef.current();
      sendSubtitlesRef.current();
    });
    channel.on('broadcast', { event: ROOM_EVENTS.upload }, ({ payload }) => {
      if (!actingRef.current) return;
      const done = assemblerRef.current.add(payload);
      if (!done) return;
      const uploads = uploadsRef.current;
      uploads.set(done.id, done.chunks);
      while (uploads.size > MAX_FINISHED_UPLOADS) uploads.delete(uploads.keys().next().value as string);
    });
    channel.on('broadcast', { event: ROOM_EVENTS.command }, ({ payload }) => {
      if (!actingRef.current) return;
      const cmd = payload as RemoteCommand;
      if (typeof cmd?.id !== 'string') return;
      const by = typeof cmd.by === 'string' && cmd.by.trim() ? cmd.by.trim().slice(0, 40) : 'Helper';
      const ack = (error?: string, result?: RemoteResult) =>
        void channel.send({
          type: 'broadcast',
          event: ROOM_EVENTS.ack,
          payload: { id: cmd.id, error, result } satisfies RemoteAck,
        });
      // Re-check expiry here too: the timer may not have fired yet in a throttled tab.
      const current = obsRef.current.room;
      if (!current || current.roomId !== roomId || current.expiresAt <= Date.now()) {
        ack('This invite has expired or was revoked');
        return;
      }
      execute(cmd, by, true).then(
        (result) => ack(undefined, result),
        (err: unknown) => ack(errorMessage(err)),
      );
    });

    channel.subscribe((status) => {
      if (status === 'SUBSCRIBED') {
        setChannelStatus('live');
        void channel.track({ role: 'host', name: HOST_NAME, joinedAt } satisfies PresenceMeta);
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        setChannelStatus('error');
      }
    });

    const assembler = assemblerRef.current;
    const uploads = uploadsRef.current;
    return () => {
      actingRef.current = false;
      assembler.clear();
      uploads.clear();
      if (channelRef.current === channel) channelRef.current = null;
      void supabase.removeChannel(channel);
    };
  }, [roomId, obs.status, execute]);

  // ── Subtitles for helpers ─────────────────────────────────────────────────
  // Settings ride along with every state message; the tracks are sent only when they change.
  const storedSubtitles = obs.subtitles;
  const tracksHash = useMemo(
    () =>
      storedSubtitles ? hashString(JSON.stringify([storedSubtitles.tracks, storedSubtitles.songs ?? null])) : null,
    [storedSubtitles],
  );
  const subtitlesMeta = useMemo<SubtitlesMeta | null>(() => {
    // Playlist subtitles are read from the streamer's music folder, so only their panel manages
    // them; helpers still get the lines, for a subtitle overlay in their own OBS.
    if (!storedSubtitles || !tracksHash) return null;
    const { tracks: _tracks, songs: _songs, ignored: _ignored, ...rest } = storedSubtitles;
    return { ...rest, tracksHash };
  }, [storedSubtitles, tracksHash]);

  // Every save re-reads the subtitles from OBS as new objects, so the tracks are tracked by
  // hash: only a real change of tracks resends them; settings go with the state.
  const subtitlesRef = useRef(storedSubtitles);
  useEffect(() => {
    subtitlesRef.current = storedSubtitles;
  }, [storedSubtitles]);
  useEffect(() => {
    sendSubtitlesRef.current = () => {
      const channel = channelRef.current;
      const stored = subtitlesRef.current;
      if (!channel || !actingRef.current || !stored || !tracksHash) return;
      const lines: SubtitlesLines = {
        tracksHash,
        tracks: stored.tracks,
        ...(stored.songs ? { songs: stored.songs } : {}),
      };
      encodeTransfer(`${tracksHash}.${newClientId()}`, lines).then(
        (chunks) => {
          if (channelRef.current !== channel) return;
          for (const chunk of chunks) void channel.send({ type: 'broadcast', event: ROOM_EVENTS.subtitles, payload: chunk });
        },
        (err: unknown) => console.error('[useCueRoomHost] sending subtitles failed:', err),
      );
    };
    sendSubtitlesRef.current();
  }, [tracksHash]);

  // ── State broadcast ───────────────────────────────────────────────────────
  const { show, showLoaded, media, mediaError, scenes, programScene, studioMode } = obs;
  const expiresAt = room?.expiresAt ?? 0;
  useEffect(() => {
    sendStateRef.current = () => {
      const channel = channelRef.current;
      if (!channel || !actingRef.current) return;
      const payload: RemoteState = {
        show: withoutEmbeddedArt(show),
        showLoaded,
        media,
        mediaError,
        scenes,
        programScene,
        studioMode,
        autoScene,
        subtitles: subtitlesMeta,
        activity,
        expiresAt,
        sentAt: Date.now(),
      };
      void channel.send({ type: 'broadcast', event: ROOM_EVENTS.state, payload });
    };
    sendStateRef.current();
  }, [show, showLoaded, media, mediaError, scenes, programScene, studioMode, autoScene, subtitlesMeta, activity, expiresAt]);

  useEffect(() => {
    if (channelStatus !== 'live') return;
    const id = setInterval(() => sendStateRef.current(), HEARTBEAT_MS);
    return () => clearInterval(id);
  }, [channelStatus]);

  // ── Invite management ─────────────────────────────────────────────────────
  const { saveRoom } = obs;
  const createRoom = useCallback(
    async (hours: number) => {
      // A new link replaces the old one, so anyone still holding the old link is cut off.
      void channelRef.current?.send({ type: 'broadcast', event: ROOM_EVENTS.closed, payload: {} });
      await saveRoom({ roomId: newRoomId(), expiresAt: Date.now() + hours * 3_600_000 });
    },
    [saveRoom],
  );

  const revokeRoom = useCallback(async () => {
    void channelRef.current?.send({ type: 'broadcast', event: ROOM_EVENTS.closed, payload: {} });
    await saveRoom(null);
  }, [saveRoom]);

  // ── The streamer's own actions, logged like a helper's ────────────────────
  const source = useMemo<CueSource>(
    () => ({
      status: obs.status,
      error: obs.error,
      mediaError: obs.mediaError,
      media: obs.media,
      show: obs.show,
      showLoaded: obs.showLoaded,
      scenes: obs.scenes,
      programScene: obs.programScene,
      studioMode: obs.studioMode,
      saveShow: async (next) => {
        if (next) await execute({ type: 'saveShow', show: next }, HOST_NAME, false);
        else await obs.saveShow(null);
      },
      mediaAction: async (action) => void (await execute({ type: 'mediaAction', action }, HOST_NAME, false)),
      seekMedia: async (ms) => void (await execute({ type: 'seek', ms }, HOST_NAME, false)),
      nudgeMedia: async (offsetMs) => void (await execute({ type: 'nudge', offsetMs }, HOST_NAME, false)),
      switchScene: async (sceneName) => {
        await obs.switchScene(sceneName);
        setActivity({ by: 'Auto', text: `Scene → ${sceneName}`, at: Date.now() });
      },
    }),
    [obs, execute],
  );

  const changeAutoScene = useCallback(
    (on: boolean) => void execute({ type: 'setAutoScene', on }, HOST_NAME, false),
    [execute],
  );

  return { room, channelStatus, helpers, activity, createRoom, revokeRoom, source, changeAutoScene };
}
