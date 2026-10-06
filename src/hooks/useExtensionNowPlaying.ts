import { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase } from '../lib/supabaseClient';
import type { NowPlayingTrack, UseLastFmNowPlayingResult } from './useLastFmNowPlaying';

/** Row shape of `extension_now_playing` (see supabase/schema.sql). */
interface ExtensionRow {
  video_id: string | null;
  title: string | null;
  artist: string | null;
  album: string | null;
  artwork_url: string | null;
  source: 'youtube' | 'ytmusic' | null;
  status: 'playing' | 'paused' | 'offline';
  position_ms: number | null;
  duration_ms: number | null;
  playback_rate: number | null;
  updated_at: string | null;
}

const COLUMNS =
  'video_id, title, artist, album, artwork_url, source, status, position_ms, duration_ms, playback_rate, updated_at';

/**
 * The extension heartbeats every 15s while playing. Three missed beats means the
 * browser or tab is gone without having said goodbye, so stop showing "playing".
 */
const STALE_AFTER_MS = 45_000;
const STALE_CHECK_MS = 5_000;

export type ExtensionConnectionStatus = 'connecting' | 'subscribed' | 'error';

export interface UseExtensionNowPlayingResult extends UseLastFmNowPlayingResult {
  connectionStatus: ExtensionConnectionStatus;
  /** Raw row state from the extension, before staleness is applied. */
  rowStatus: ExtensionRow['status'] | null;
  source: ExtensionRow['source'];
  /** Epoch ms of the extension's last write, or null if it has never written. */
  lastUpdateAt: number | null;
  /** True when the extension said "playing" but its heartbeat has gone quiet. */
  isStale: boolean;
  /** Mark the row offline so the widget shows "Nothing playing". */
  clear: () => Promise<void>;
}

interface Received {
  row: ExtensionRow;
  /** Local time at which `row.position_ms` was true. */
  at: number;
}

/**
 * @param fromFetch the initial fetch reads a row that may be seconds old, so age it by
 * `updated_at`. Realtime payloads are fresh, which also keeps this immune to clock
 * skew between the machine running Chrome and the one running OBS.
 */
function receive(row: ExtensionRow, fromFetch: boolean): Received {
  const age =
    fromFetch && row.updated_at
      ? Math.min(Math.max(Date.now() - Date.parse(row.updated_at), 0), STALE_AFTER_MS + 1)
      : 0;
  return { row, at: Date.now() - age };
}

/**
 * Now-playing source fed by the browser extension (?mode=extension). Subscribes to the
 * single `extension_now_playing` row; the extension only writes on events, so the
 * position is interpolated client-side from `positionAt`.
 */
export function useExtensionNowPlaying(): UseExtensionNowPlayingResult {
  const [received, setReceived] = useState<Received | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [connectionStatus, setConnectionStatus] = useState<ExtensionConnectionStatus>('connecting');
  // The `received` value that was last seen going stale. Keyed by value so a fresh
  // payload clears staleness immediately instead of waiting for the next check.
  const [staleFor, setStaleFor] = useState<Received | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function load() {
      try {
        const { data, error: fetchError } = await supabase
          .from('extension_now_playing')
          .select(COLUMNS)
          .eq('id', 1)
          .single();
        if (cancelled) return;
        if (fetchError) {
          console.error('[useExtensionNowPlaying] initial fetch failed:', fetchError);
          setError(fetchError.message);
        } else if (data) {
          setError(null);
          setReceived(receive(data as ExtensionRow, true));
        }
      } catch (err) {
        console.error('[useExtensionNowPlaying] unexpected error during fetch:', err);
        if (!cancelled) setError('Could not reach Supabase');
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    }

    const channel = supabase
      .channel('extension_now_playing_realtime')
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'extension_now_playing' },
        (payload) => {
          setError(null);
          setReceived(receive(payload.new as ExtensionRow, false));
        },
      )
      // Refetch whenever the socket (re)connects so a dropped connection can't leave
      // the widget showing a stale state.
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          setConnectionStatus('subscribed');
          void load();
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          setConnectionStatus('error');
        } else {
          setConnectionStatus('connecting');
        }
      });

    return () => {
      cancelled = true;
      supabase.removeChannel(channel);
    };
  }, []);

  useEffect(() => {
    const id = setInterval(() => {
      if (received?.row.status === 'playing' && Date.now() - received.at > STALE_AFTER_MS) {
        setStaleFor(received);
      }
    }, STALE_CHECK_MS);
    return () => clearInterval(id);
  }, [received]);

  const track = useMemo<NowPlayingTrack | null>(() => {
    if (!received) return null;
    const { row, at } = received;
    if (row.status === 'offline' || !row.title) return null;
    // The initial fetch can already be stale before the interval has run once.
    if (staleFor === received) return null;
    if (row.status === 'playing' && Date.now() - at > STALE_AFTER_MS) return null;

    const artist = row.artist ?? '';
    return {
      trackId: `${artist}::${row.title}`,
      artist,
      title: row.title,
      album: row.album ?? '',
      artworkUrl: row.artwork_url,
      status: row.status,
      positionMs: row.position_ms ?? undefined,
      positionAt: at,
      durationMs: row.duration_ms ?? undefined,
      playbackRate: row.playback_rate ?? 1,
    };
  }, [received, staleFor]);

  const clear = useCallback(async () => {
    const { error: updateError } = await supabase
      .from('extension_now_playing')
      .update({ status: 'offline', updated_at: new Date().toISOString() })
      .eq('id', 1);
    if (updateError) console.error('[useExtensionNowPlaying] clear failed:', updateError);
  }, []);

  const isStale =
    !!received &&
    received.row.status === 'playing' &&
    (staleFor === received || Date.now() - received.at > STALE_AFTER_MS);

  return {
    track,
    isLoading,
    error,
    connectionStatus,
    rowStatus: received?.row.status ?? null,
    source: received?.row.source ?? null,
    lastUpdateAt: received?.row.updated_at ? Date.parse(received.row.updated_at) : null,
    isStale,
    clear,
  };
}
