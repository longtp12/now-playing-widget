import { useState, useEffect, useCallback } from 'react';
import { supabase } from '../lib/supabaseClient';
import type { CountdownState } from '../types/countdown';

type ConnectionStatus = 'connecting' | 'subscribed' | 'error';

interface UseCountdownStoreResult {
  countdown: CountdownState;
  connectionStatus: ConnectionStatus;
  loaded: boolean;
  setCountdown: (updates: Partial<CountdownState>) => Promise<void>;
  clearCountdown: () => Promise<void>;
}

const DEFAULT_STATE: CountdownState = {
  title: 'Pre-Show',
  targetTime: null,
  backgroundUrl: null,
  widthMode: 'auto',
  manualWidth: null,
  manualRows: null,
};

export function useCountdownStore(): UseCountdownStoreResult {
  const [localState, setLocalState] = useState<CountdownState>(DEFAULT_STATE);
  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>('connecting');
  const [loaded, setLoaded] = useState(false);

  // Fetch current row on mount
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const { data, error } = await supabase
          .from('countdown_state')
          .select('title, target_time, background_url, width_mode, manual_width, manual_rows')
          .eq('id', 1)
          .single();
        if (cancelled) return;
        if (error) {
          console.error('[useCountdownStore] initial fetch failed:', error);
          setLoaded(true);
          return;
        }
        if (data) {
          setLocalState({
            title: data.title ?? 'Pre-Show',
            targetTime: data.target_time,
            backgroundUrl: data.background_url,
            widthMode: data.width_mode ?? 'auto',
            manualWidth: data.manual_width,
            manualRows: data.manual_rows,
          });
        }
        setLoaded(true);
      } catch (err) {
        console.error('[useCountdownStore] unexpected error during fetch:', err);
        if (!cancelled) setLoaded(true);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  // Subscribe to realtime changes so the overlay updates live when the
  // control panel (possibly on a different device) writes new data.
  useEffect(() => {
    const channel = supabase
      .channel('countdown_realtime')
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'countdown_state' },
        (payload) => {
          const row = payload.new as {
            title: string | null;
            target_time: string | null;
            background_url: string | null;
            width_mode: string | null;
            manual_width: number | null;
            manual_rows: number | null;
          };
          setLocalState({
            title: row.title ?? 'Pre-Show',
            targetTime: row.target_time,
            backgroundUrl: row.background_url,
            widthMode: (row.width_mode as CountdownState['widthMode']) ?? 'auto',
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

  const setCountdown = useCallback(async (updates: Partial<CountdownState>) => {
    try {
      const payload: Record<string, unknown> = {};
      if ('title' in updates) payload.title = updates.title;
      if ('targetTime' in updates) payload.target_time = updates.targetTime;
      if ('backgroundUrl' in updates) payload.background_url = updates.backgroundUrl;
      if ('widthMode' in updates) payload.width_mode = updates.widthMode;
      if ('manualWidth' in updates) payload.manual_width = updates.manualWidth;
      if ('manualRows' in updates) payload.manual_rows = updates.manualRows;

      const { error } = await supabase.from('countdown_state').update(payload).eq('id', 1);
      if (error) console.error('[useCountdownStore] setCountdown failed:', error);
    } catch (err) {
      console.error('[useCountdownStore] unexpected error in setCountdown:', err);
    }
  }, []);

  const clearCountdown = useCallback(async () => {
    try {
      const { error } = await supabase
        .from('countdown_state')
        .update({
          title: DEFAULT_STATE.title,
          target_time: null,
          background_url: null,
          width_mode: DEFAULT_STATE.widthMode,
          manual_width: null,
          manual_rows: null,
        })
        .eq('id', 1);
      if (error) console.error('[useCountdownStore] clearCountdown failed:', error);
    } catch (err) {
      console.error('[useCountdownStore] unexpected error in clearCountdown:', err);
    }
  }, []);

  return { countdown: localState, connectionStatus, loaded, setCountdown, clearCountdown };
}
