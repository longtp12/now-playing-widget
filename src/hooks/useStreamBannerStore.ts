import { useState, useEffect, useCallback } from 'react';
import { supabase } from '../lib/supabaseClient';
import type { StreamBannerState } from '../types/streamBanner';

type ConnectionStatus = 'connecting' | 'subscribed' | 'error';

interface UseStreamBannerStoreResult {
  banner: StreamBannerState;
  connectionStatus: ConnectionStatus;
  loaded: boolean;
  setBanner: (updates: Partial<StreamBannerState>) => Promise<void>;
  clearBanner: () => Promise<void>;
}

const DEFAULT_STATE: StreamBannerState = {
  streamName: null,
  backgroundUrl: null,
  widthMode: 'auto',
  manualWidth: null,
  manualRows: null,
};

export function useStreamBannerStore(): UseStreamBannerStoreResult {
  const [localState, setLocalState] = useState<StreamBannerState>(DEFAULT_STATE);
  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>('connecting');
  const [loaded, setLoaded] = useState(false);

  // Fetch current row on mount
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const { data, error } = await supabase
          .from('stream_banner_state')
          .select('stream_name, background_url, width_mode, manual_width, manual_rows')
          .eq('id', 1)
          .single();
        if (cancelled) return;
        if (error) {
          console.error('[useStreamBannerStore] initial fetch failed:', error);
          setLoaded(true);
          return;
        }
        if (data) {
          setLocalState({
            streamName: data.stream_name,
            backgroundUrl: data.background_url,
            widthMode: data.width_mode ?? 'auto',
            manualWidth: data.manual_width,
            manualRows: data.manual_rows,
          });
        }
        setLoaded(true);
      } catch (err) {
        console.error('[useStreamBannerStore] unexpected error during fetch:', err);
        if (!cancelled) setLoaded(true);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  // Subscribe to realtime changes so the overlay updates live when the
  // control panel (possibly on a different device) writes new data.
  useEffect(() => {
    const channel = supabase
      .channel('stream_banner_realtime')
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'stream_banner_state' },
        (payload) => {
          const row = payload.new as {
            stream_name: string | null;
            background_url: string | null;
            width_mode: string | null;
            manual_width: number | null;
            manual_rows: number | null;
          };
          setLocalState({
            streamName: row.stream_name,
            backgroundUrl: row.background_url,
            widthMode: (row.width_mode as StreamBannerState['widthMode']) ?? 'auto',
            manualWidth: row.manual_width,
            manualRows: row.manual_rows,
          });
        }
      )
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') setConnectionStatus('subscribed');
        else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') setConnectionStatus('error');
        else setConnectionStatus('connecting');
      });

    return () => {
      supabase.removeChannel(channel);
    };
  }, []);

  const setBanner = useCallback(async (updates: Partial<StreamBannerState>) => {
    try {
      const payload: Record<string, unknown> = {};
      if ('streamName' in updates) payload.stream_name = updates.streamName;
      if ('backgroundUrl' in updates) payload.background_url = updates.backgroundUrl;
      if ('widthMode' in updates) payload.width_mode = updates.widthMode;
      if ('manualWidth' in updates) payload.manual_width = updates.manualWidth;
      if ('manualRows' in updates) payload.manual_rows = updates.manualRows;

      const { error } = await supabase.from('stream_banner_state').update(payload).eq('id', 1);
      if (error) console.error('[useStreamBannerStore] setBanner failed:', error);
    } catch (err) {
      console.error('[useStreamBannerStore] unexpected error in setBanner:', err);
    }
  }, []);

  // Clears only streamName (reverts to default "LIVE" mode) — backgroundUrl
  // is intentionally left untouched so it persists across name changes.
  const clearBanner = useCallback(async () => {
    try {
      const { error } = await supabase
        .from('stream_banner_state')
        .update({ stream_name: null })
        .eq('id', 1);
      if (error) console.error('[useStreamBannerStore] clearBanner failed:', error);
    } catch (err) {
      console.error('[useStreamBannerStore] unexpected error in clearBanner:', err);
    }
  }, []);

  return { banner: localState, connectionStatus, loaded, setBanner, clearBanner };
}
