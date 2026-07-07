import { useState, useEffect, useCallback } from 'react';
import { supabase } from '../lib/supabaseClient';
import type { UpNextState } from '../types/upnext';

type ConnectionStatus = 'connecting' | 'subscribed' | 'error';

interface UseUpNextStoreResult {
  upNext: UpNextState;
  connectionStatus: ConnectionStatus;
  setUpNext: (state: UpNextState) => Promise<void>;
  clearUpNext: () => Promise<void>;
}

const EMPTY_STATE: UpNextState = { title: null, artist: null, artUrl: null };

export function useUpNextStore(): UseUpNextStoreResult {
  const [localState, setLocalState] = useState<UpNextState>(EMPTY_STATE);
  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>('connecting');

  // Fetch current row on mount
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const { data, error } = await supabase
          .from('up_next_state')
          .select('title, artist, art_url')
          .eq('id', 1)
          .single();
        if (cancelled) return;
        if (error) {
          console.error('[useUpNextStore] initial fetch failed:', error);
          return;
        }
        if (data) {
          setLocalState({ title: data.title, artist: data.artist, artUrl: data.art_url });
        }
      } catch (err) {
        console.error('[useUpNextStore] unexpected error during fetch:', err);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  // Subscribe to realtime changes so the overlay updates live when the
  // control panel (possibly on a different device) writes a new track.
  useEffect(() => {
    const channel = supabase
      .channel('up_next_realtime')
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'up_next_state' },
        (payload) => {
          const row = payload.new as { title: string | null; artist: string | null; art_url: string | null };
          setLocalState({ title: row.title, artist: row.artist, artUrl: row.art_url });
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

  const setUpNext = useCallback(async ({ title, artist, artUrl }: UpNextState) => {
    try {
      const { error } = await supabase
        .from('up_next_state')
        .update({ title, artist, art_url: artUrl, updated_at: new Date().toISOString() })
        .eq('id', 1);
      if (error) console.error('[useUpNextStore] setUpNext failed:', error);
    } catch (err) {
      console.error('[useUpNextStore] unexpected error in setUpNext:', err);
    }
  }, []);

  const clearUpNext = useCallback(async () => {
    try {
      const { error } = await supabase
        .from('up_next_state')
        .update({ title: null, artist: null, art_url: null, updated_at: new Date().toISOString() })
        .eq('id', 1);
      if (error) console.error('[useUpNextStore] clearUpNext failed:', error);
    } catch (err) {
      console.error('[useUpNextStore] unexpected error in clearUpNext:', err);
    }
  }, []);

  return { upNext: localState, connectionStatus, setUpNext, clearUpNext };
}
