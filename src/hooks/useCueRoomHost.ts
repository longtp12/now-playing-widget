import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { supabase, supabaseConfigured } from '../lib/supabaseClient';
import { toCueShow } from '../lib/cueSheet';
import {
  HEARTBEAT_MS,
  MAX_NUDGE_MS,
  MAX_REMOTE_CUES,
  ROOM_EVENTS,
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
  type RemoteState,
} from '../lib/cueRemote';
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

  /** Runs one command against OBS and logs it. `remote` commands are validated first. */
  const execute = useCallback(async (cmd: RemoteCommandBody, by: string, remote: boolean) => {
    const o = obsRef.current;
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
          // Picking the video source stays with the streamer.
          show = { ...parsed, sourceName: o.show?.sourceName ?? '' };
        }
        await o.saveShow(show);
        break;
      }
      case 'setAutoScene':
        setAutoSceneRef.current(Boolean(cmd.on));
        break;
      default:
        throw new Error('Unknown command');
    }
    setActivity({ by, text: describeCommand(cmd, obsRef.current.show), at: Date.now() });
  }, []);

  // ── Channel ───────────────────────────────────────────────────────────────
  const roomId = room?.roomId ?? null;
  const sendStateRef = useRef<() => void>(() => {});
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
      if (actingRef.current && !wasActing) sendStateRef.current();
    });
    channel.on('broadcast', { event: ROOM_EVENTS.hello }, () => {
      if (actingRef.current) sendStateRef.current();
    });
    channel.on('broadcast', { event: ROOM_EVENTS.command }, ({ payload }) => {
      if (!actingRef.current) return;
      const cmd = payload as RemoteCommand;
      if (typeof cmd?.id !== 'string') return;
      const by = typeof cmd.by === 'string' && cmd.by.trim() ? cmd.by.trim().slice(0, 40) : 'Helper';
      const ack = (error?: string) =>
        void channel.send({ type: 'broadcast', event: ROOM_EVENTS.ack, payload: { id: cmd.id, error } satisfies RemoteAck });
      // Re-check expiry here too: the timer may not have fired yet in a throttled tab.
      const current = obsRef.current.room;
      if (!current || current.roomId !== roomId || current.expiresAt <= Date.now()) {
        ack('This invite has expired or was revoked');
        return;
      }
      execute(cmd, by, true).then(
        () => ack(),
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

    return () => {
      actingRef.current = false;
      if (channelRef.current === channel) channelRef.current = null;
      void supabase.removeChannel(channel);
    };
  }, [roomId, obs.status, execute]);

  // ── State broadcast ───────────────────────────────────────────────────────
  const { show, showLoaded, media, mediaError, scenes, programScene, studioMode } = obs;
  const expiresAt = room?.expiresAt ?? 0;
  useEffect(() => {
    sendStateRef.current = () => {
      const channel = channelRef.current;
      if (!channel || !actingRef.current) return;
      const payload: RemoteState = {
        show,
        showLoaded,
        media,
        mediaError,
        scenes,
        programScene,
        studioMode,
        autoScene,
        activity,
        expiresAt,
        sentAt: Date.now(),
      };
      void channel.send({ type: 'broadcast', event: ROOM_EVENTS.state, payload });
    };
    sendStateRef.current();
  }, [show, showLoaded, media, mediaError, scenes, programScene, studioMode, autoScene, activity, expiresAt]);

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
      saveShow: (next) => (next ? execute({ type: 'saveShow', show: next }, HOST_NAME, false) : obs.saveShow(null)),
      mediaAction: (action) => execute({ type: 'mediaAction', action }, HOST_NAME, false),
      seekMedia: (ms) => execute({ type: 'seek', ms }, HOST_NAME, false),
      nudgeMedia: (offsetMs) => execute({ type: 'nudge', offsetMs }, HOST_NAME, false),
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
