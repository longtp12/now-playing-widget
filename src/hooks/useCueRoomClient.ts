import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { supabase, supabaseConfigured } from '../lib/supabaseClient';
import {
  COMMAND_TIMEOUT_MS,
  HOST_TIMEOUT_MS,
  ROOM_EVENTS,
  channelName,
  newClientId,
  type CueActivity,
  type RemoteAck,
  type RemoteCommandBody,
  type RemoteState,
} from '../lib/cueRemote';
import { mediaCursorNow, type CueSource, type MediaStatus, type ObsStatus } from './useObs';

export interface UseCueRoomClientResult {
  source: CueSource;
  hostOnline: boolean;
  autoScene: boolean;
  /** Asks the streamer's panel to turn scene switching on/off. */
  setAutoScene: (on: boolean) => Promise<void>;
  activity: CueActivity | null;
  expiresAt: number | null;
}

interface Pending {
  resolve: () => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

const EXPIRED = 'This invite has expired or was revoked. Ask the streamer for a new link.';

/** The host's media baseline, moved onto this computer's clock. */
function rebaseMedia(media: MediaStatus | null, sentAt: number): MediaStatus | null {
  return media ? { ...media, cursorMs: mediaCursorNow(media, sentAt), at: Date.now() } : null;
}

/**
 * A helper's side of a cue room: mirrors the streamer's panel state from the room's
 * broadcast channel and sends commands for the streamer's panel to run against OBS.
 * Returns the same shape the panel gets from OBS directly, so the UI is shared.
 */
export function useCueRoomClient(roomId: string, name: string): UseCueRoomClientResult {
  const [state, setState] = useState<RemoteState | null>(null);
  const [media, setMedia] = useState<MediaStatus | null>(null);
  const [hostOnline, setHostOnline] = useState(false);
  const [closed, setClosed] = useState(false);
  const [channelError, setChannelError] = useState(false);
  const [joinedAt] = useState(() => Date.now());
  const [lastHeard, setLastHeard] = useState(0);
  const channelRef = useRef<RealtimeChannel | null>(null);
  const pendingRef = useRef(new Map<string, Pending>());

  // Re-evaluate the timeouts below even when nothing arrives.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 2_000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    if (!supabaseConfigured) return;
    const pending = pendingRef.current;
    const channel = supabase.channel(channelName(roomId), {
      config: { presence: { key: newClientId() }, broadcast: { self: false } },
    });
    channelRef.current = channel;

    channel.on('broadcast', { event: ROOM_EVENTS.state }, ({ payload }) => {
      const next = payload as RemoteState;
      setLastHeard(Date.now());
      setState(next);
      setMedia(rebaseMedia(next.media, next.sentAt));
    });
    channel.on('broadcast', { event: ROOM_EVENTS.ack }, ({ payload }) => {
      const ack = payload as RemoteAck;
      const entry = pending.get(ack.id);
      if (!entry) return;
      pending.delete(ack.id);
      clearTimeout(entry.timer);
      if (ack.error) entry.reject(new Error(ack.error));
      else entry.resolve();
    });
    channel.on('broadcast', { event: ROOM_EVENTS.closed }, () => setClosed(true));
    channel.on('presence', { event: 'sync' }, () => {
      const metas = Object.values(channel.presenceState<{ role?: string }>()).flat();
      setHostOnline(metas.some((m) => m.role === 'host'));
    });

    channel.subscribe((status) => {
      if (status === 'SUBSCRIBED') {
        setChannelError(false);
        void channel.track({ role: 'helper', name, joinedAt: Date.now() });
        void channel.send({ type: 'broadcast', event: ROOM_EVENTS.hello, payload: {} });
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        setChannelError(true);
      }
    });

    return () => {
      for (const entry of pending.values()) {
        clearTimeout(entry.timer);
        entry.reject(new Error('Disconnected'));
      }
      pending.clear();
      if (channelRef.current === channel) channelRef.current = null;
      void supabase.removeChannel(channel);
    };
  }, [roomId, name]);

  // ── Status ────────────────────────────────────────────────────────────────
  const expiresAt = state?.expiresAt ?? null;
  const expired = closed || (expiresAt !== null && expiresAt <= now);
  const hostReachable = hostOnline || now - lastHeard < HOST_TIMEOUT_MS;
  let status: ObsStatus = 'connected';
  let error: string | null = null;
  if (!supabaseConfigured) {
    status = 'error';
    error = 'Remote control needs the Supabase settings this site was built without.';
  } else if (expired) {
    status = 'error';
    error = EXPIRED;
  } else if (channelError) {
    status = 'error';
    error = "Can't reach the relay (Supabase Realtime). Check your internet connection.";
  } else if (!state) {
    if (now - joinedAt > HOST_TIMEOUT_MS && !hostOnline) {
      status = 'error';
      error = "Can't reach the streamer's control page. It may be closed, or the invite expired or was revoked.";
    } else {
      status = 'connecting';
    }
  } else if (!hostReachable) {
    status = 'error';
    error = "The streamer's control page went offline. It reconnects on its own when they reopen it.";
  }

  // ── Commands ──────────────────────────────────────────────────────────────
  const canSend = status === 'connected';
  const send = useCallback(
    (body: RemoteCommandBody): Promise<void> => {
      const channel = channelRef.current;
      if (!channel || !canSend) return Promise.reject(new Error("The streamer's control page isn't reachable"));
      const id = newClientId();
      return new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          pendingRef.current.delete(id);
          reject(new Error("The streamer's control page didn't answer"));
        }, COMMAND_TIMEOUT_MS);
        pendingRef.current.set(id, { resolve, reject, timer });
        void channel.send({ type: 'broadcast', event: ROOM_EVENTS.command, payload: { ...body, id, by: name } });
      });
    },
    [canSend, name],
  );

  const source = useMemo<CueSource>(
    () => ({
      status,
      error,
      mediaError: state?.mediaError ?? null,
      media: status === 'connected' ? media : null,
      show: state?.show ?? null,
      showLoaded: state?.showLoaded ?? false,
      scenes: state?.scenes ?? [],
      programScene: state?.programScene ?? null,
      studioMode: state?.studioMode ?? false,
      saveShow: async (show) => {
        if (!show) throw new Error('Only the streamer can remove the show');
        await send({ type: 'saveShow', show });
      },
      mediaAction: (action) => send({ type: 'mediaAction', action }),
      seekMedia: (ms) => send({ type: 'seek', ms }),
      nudgeMedia: (offsetMs) => send({ type: 'nudge', offsetMs }),
      switchScene: () => Promise.reject(new Error('Scenes switch from the streamer’s panel')),
    }),
    [status, error, state, media, send],
  );

  const setAutoScene = useCallback((on: boolean) => send({ type: 'setAutoScene', on }), [send]);

  return {
    source,
    hostOnline: hostReachable,
    autoScene: state?.autoScene ?? false,
    setAutoScene,
    activity: state?.activity ?? null,
    expiresAt,
  };
}
