import { useState, useEffect, useCallback } from 'react';
import { supabase } from '../lib/supabaseClient';
import type { GuestSpotlightState } from '../types/upnext';

type ConnectionStatus = 'connecting' | 'subscribed' | 'error';

interface UseGuestSpotlightStoreResult {
  guest: GuestSpotlightState;
  connectionStatus: ConnectionStatus;
  setGuest: (state: GuestSpotlightState) => Promise<void>;
  clearGuest: () => Promise<void>;
}

const EMPTY_STATE: GuestSpotlightState = { displayName: null, handle: null, avatarUrl: null };

export function useGuestSpotlightStore(): UseGuestSpotlightStoreResult {
  const [localState, setLocalState] = useState<GuestSpotlightState>(EMPTY_STATE);
  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>('connecting');

  // Fetch current row on mount
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const { data, error } = await supabase
          .from('guest_spotlight_state')
          .select('display_name, handle, avatar_url')
          .eq('id', 1)
          .single();
        if (cancelled) return;
        if (error) {
          console.error('[useGuestSpotlightStore] initial fetch failed:', error);
          return;
        }
        if (data) {
          setLocalState({
            displayName: data.display_name,
            handle: data.handle,
            avatarUrl: data.avatar_url,
          });
        }
      } catch (err) {
        console.error('[useGuestSpotlightStore] unexpected error during fetch:', err);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  // Subscribe to realtime changes so the overlay updates live when the
  // control panel (possibly on a different device) writes new guest info.
  useEffect(() => {
    const channel = supabase
      .channel('guest_spotlight_realtime')
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'guest_spotlight_state' },
        (payload) => {
          const row = payload.new as {
            display_name: string | null;
            handle: string | null;
            avatar_url: string | null;
          };
          setLocalState({
            displayName: row.display_name,
            handle: row.handle,
            avatarUrl: row.avatar_url,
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

  const setGuest = useCallback(async ({ displayName, handle, avatarUrl }: GuestSpotlightState) => {
    try {
      const { error } = await supabase
        .from('guest_spotlight_state')
        .update({
          display_name: displayName,
          handle,
          avatar_url: avatarUrl,
          updated_at: new Date().toISOString(),
        })
        .eq('id', 1);
      if (error) console.error('[useGuestSpotlightStore] setGuest failed:', error);
    } catch (err) {
      console.error('[useGuestSpotlightStore] unexpected error in setGuest:', err);
    }
  }, []);

  const clearGuest = useCallback(async () => {
    try {
      const { error } = await supabase
        .from('guest_spotlight_state')
        .update({
          display_name: null,
          handle: null,
          avatar_url: null,
          updated_at: new Date().toISOString(),
        })
        .eq('id', 1);
      if (error) console.error('[useGuestSpotlightStore] clearGuest failed:', error);
    } catch (err) {
      console.error('[useGuestSpotlightStore] unexpected error in clearGuest:', err);
    }
  }, []);

  return { guest: localState, connectionStatus, setGuest, clearGuest };
}
