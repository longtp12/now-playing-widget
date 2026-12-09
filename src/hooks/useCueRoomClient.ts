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
  type RemoteResult,
  type RemoteState,
} from '../lib/cueRemote';
import { decodeTransfer, encodeTransfer, TransferAssembler } from '../lib/cueRemoteTransfer';
import { toCueSubtitles } from '../lib/subtitles';
import type { CueSubtitles, SongSubtitles, SubtitleTrack } from '../types/subtitles';
import { mediaCursorNow, type CueSource, type MediaInput, type MediaStatus, type ObsStatus } from './useObs';

export interface UseCueRoomClientResult {
  source: CueSource;
  hostOnline: boolean;
  autoScene: boolean;
  /** Asks the streamer's panel to turn scene switching on/off. */
  setAutoScene: (on: boolean) => Promise<void>;
  activity: CueActivity | null;
  expiresAt: number | null;
  /** Lists the OBS media inputs through the streamer's panel, for the video source picker. */
  listMediaInputs: () => Promise<MediaInput[]>;
  /** The subtitles stored in OBS, once their tracks have arrived. */
  subtitles: CueSubtitles | null;
  /** OBS has subtitles, but their tracks are still on the way. */
  subtitlesLoading: boolean;
  saveSubtitles: (subtitles: CueSubtitles | null) => Promise<void>;
}

/** How long to wait for subtitle tracks before asking the streamer's panel again. */
const SUBTITLES_RETRY_MS = 8_000;

interface Pending {
  resolve: (result: RemoteResult) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

const EXPIRED = 'This invite has expired or was revoked. Ask the streamer for a new link.';

/** The host's media baseline, moved onto this computer's clock. */
function rebaseMedia(media: MediaStatus | null, sentAt: number): MediaStatus | null {
  return media ? { ...media, cursorMs: mediaCursorNow(media, sentAt), at: Date.now() } : null;
}

export interface UseCueRoomClientOptions {
  /**
   * Join to follow the show only, as an overlay in a helper's own OBS: it isn't listed as
   * a helper on the streamer's panel. Commands still work, but an overlay sends none.
   */
  listenOnly?: boolean;
}

/**
 * A helper's side of a cue room: mirrors the streamer's panel state from the room's
 * broadcast channel and sends commands for the streamer's panel to run against OBS.
 * Returns the same shape the panel gets from OBS directly, so the UI is shared.
 */
export function useCueRoomClient(
  roomId: string,
  name: string,
  { listenOnly = false }: UseCueRoomClientOptions = {},
): UseCueRoomClientResult {
  const [state, setState] = useState<RemoteState | null>(null);
  const [media, setMedia] = useState<MediaStatus | null>(null);
  const [hostOnline, setHostOnline] = useState(false);
  const [closed, setClosed] = useState(false);
  const [channelError, setChannelError] = useState(false);
  const [joinedAt] = useState(() => Date.now());
  const [lastHeard, setLastHeard] = useState(0);
  const channelRef = useRef<RealtimeChannel | null>(null);
  const pendingRef = useRef(new Map<string, Pending>());
  /** The latest subtitle lines received, with the hash the streamer's panel gave them. */
  const [tracks, setTracks] = useState<{ hash: string; tracks: SubtitleTrack[]; songs?: SongSubtitles[] } | null>(
    null,
  );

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
    const assembler = new TransferAssembler();

    channel.on('broadcast', { event: ROOM_EVENTS.subtitles }, ({ payload }) => {
      const done = assembler.add(payload);
      if (!done) return;
      decodeTransfer(done.chunks).then(
        (value) => {
          const { tracksHash, tracks: raw, songs } = (value ?? {}) as Record<string, unknown>;
          const parsed = toCueSubtitles({ tracks: raw, songs });
          if (typeof tracksHash === 'string' && parsed) {
            setTracks({ hash: tracksHash, tracks: parsed.tracks, ...(parsed.songs ? { songs: parsed.songs } : {}) });
          }
        },
        (err: unknown) => console.error('[useCueRoomClient] reading subtitles failed:', err),
      );
    });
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
      else entry.resolve(ack.result);
    });
    channel.on('broadcast', { event: ROOM_EVENTS.closed }, () => setClosed(true));
    channel.on('presence', { event: 'sync' }, () => {
      const metas = Object.values(channel.presenceState<{ role?: string }>()).flat();
      setHostOnline(metas.some((m) => m.role === 'host'));
    });

    channel.subscribe((status) => {
      if (status === 'SUBSCRIBED') {
        setChannelError(false);
        // The streamer's panel lists `helper`s only; an overlay joins as a `listener`.
        void channel.track({ role: listenOnly ? 'listener' : 'helper', name, joinedAt: Date.now() });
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
      assembler.clear();
      if (channelRef.current === channel) channelRef.current = null;
      void supabase.removeChannel(channel);
    };
  }, [roomId, name, listenOnly]);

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
    (body: RemoteCommandBody): Promise<RemoteResult> => {
      const channel = channelRef.current;
      if (!channel || !canSend) return Promise.reject(new Error("The streamer's control page isn't reachable"));
      const id = newClientId();
      return new Promise<RemoteResult>((resolve, reject) => {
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
      mediaAction: async (action) => void (await send({ type: 'mediaAction', action })),
      seekMedia: async (ms) => void (await send({ type: 'seek', ms })),
      nudgeMedia: async (offsetMs) => void (await send({ type: 'nudge', offsetMs })),
      switchScene: () => Promise.reject(new Error('Scenes switch from the streamer’s panel')),
    }),
    [status, error, state, media, send],
  );

  const setAutoScene = useCallback(async (on: boolean) => void (await send({ type: 'setAutoScene', on })), [send]);
  const listMediaInputs = useCallback(async () => (await send({ type: 'listInputs' })) ?? [], [send]);

  // ── Subtitles ─────────────────────────────────────────────────────────────
  const meta = state?.subtitles ?? null;
  // State arrives as a new object every few seconds; keep `subtitles` stable while it's the same.
  const metaKey = meta ? JSON.stringify(meta) : null;
  const tracksReady = meta !== null && tracks !== null && tracks.hash === meta.tracksHash;
  const subtitles = useMemo<CueSubtitles | null>(() => {
    if (!metaKey || !tracks) return null;
    const { tracksHash, ...rest } = JSON.parse(metaKey) as NonNullable<RemoteState['subtitles']>;
    if (tracksHash !== tracks.hash) return null;
    return { ...rest, tracks: tracks.tracks, ...(tracks.songs ? { songs: tracks.songs } : {}) };
  }, [metaKey, tracks]);
  const subtitlesLoading = meta !== null && !tracksReady;

  // Tracks missed (joined mid-transfer, a dropped message): ask the streamer's panel again.
  useEffect(() => {
    if (!subtitlesLoading || status !== 'connected') return;
    const id = setInterval(() => {
      void channelRef.current?.send({ type: 'broadcast', event: ROOM_EVENTS.hello, payload: {} });
    }, SUBTITLES_RETRY_MS);
    return () => clearInterval(id);
  }, [subtitlesLoading, status]);

  const saveSubtitles = useCallback(
    async (next: CueSubtitles | null) => {
      if (!next) {
        await send({ type: 'saveSubtitles', uploadId: null });
        return;
      }
      // Same tracks as in OBS (offset, style or hidden styles changed): send just the settings.
      if (subtitles && next.tracks === subtitles.tracks && next.fileName === subtitles.fileName) {
        await send({
          type: 'updateSubtitles',
          offsetMs: next.offsetMs,
          hiddenStyles: next.hiddenStyles,
          ...(next.style ? { style: next.style } : {}),
        });
        return;
      }
      const channel = channelRef.current;
      if (!channel || !canSend) throw new Error("The streamer's control page isn't reachable");
      const uploadId = newClientId();
      for (const chunk of await encodeTransfer(uploadId, next)) {
        await channel.send({ type: 'broadcast', event: ROOM_EVENTS.upload, payload: chunk });
      }
      await send({ type: 'saveSubtitles', uploadId });
    },
    [send, subtitles, canSend],
  );

  return {
    source,
    hostOnline: hostReachable,
    autoScene: state?.autoScene ?? false,
    setAutoScene,
    activity: state?.activity ?? null,
    expiresAt,
    listMediaInputs,
    subtitles,
    subtitlesLoading,
    saveSubtitles,
  };
}
