import { useState, useEffect, useCallback } from 'react';
import { supabase } from '../lib/supabaseClient';
import type { SetlistSong } from '../types/upnext';

type ConnectionStatus = 'connecting' | 'subscribed' | 'error';

export interface UseSetlistSongsResult {
  songs: SetlistSong[];
  connectionStatus: ConnectionStatus;
  addSong: (song: Omit<SetlistSong, 'id'>) => Promise<void>;
  removeSong: (id: string) => Promise<void>;
  moveSongUp: (id: string) => Promise<void>;
  moveSongDown: (id: string) => Promise<void>;
}

export function useSetlistSongs(): UseSetlistSongsResult {
  const [songs, setSongs] = useState<SetlistSong[]>([]);
  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>('connecting');

  // Fetch current songs on mount
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { data, error } = await supabase
        .from('setlist_songs')
        .select('songs')
        .eq('id', 1)
        .single();
      if (cancelled) return;
      if (error) { console.error('[useSetlistSongs] fetch failed:', error); return; }
      if (data) setSongs(data.songs as SetlistSong[]);
    })();
    return () => { cancelled = true; };
  }, []);

  // Subscribe to realtime so overlays update instantly when the control panel writes
  useEffect(() => {
    const channel = supabase
      .channel('setlist_songs_realtime')
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'setlist_songs' },
        (payload) => {
          const row = payload.new as { songs: SetlistSong[] };
          setSongs(row.songs);
        }
      )
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') setConnectionStatus('subscribed');
        else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') setConnectionStatus('error');
        else setConnectionStatus('connecting');
      });

    return () => { supabase.removeChannel(channel); };
  }, []);

  /** Write the full array back in one update — all mutations go through here. */
  const updateSongs = useCallback(async (next: SetlistSong[]) => {
    const { error } = await supabase
      .from('setlist_songs')
      .update({ songs: next })
      .eq('id', 1);
    if (error) console.error('[useSetlistSongs] update failed:', error);
  }, []);

  const addSong = useCallback(async (song: Omit<SetlistSong, 'id'>) => {
    setSongs((prev) => {
      const next = [...prev, { ...song, id: crypto.randomUUID() }];
      updateSongs(next);
      return next;
    });
  }, [updateSongs]);

  const removeSong = useCallback(async (id: string) => {
    setSongs((prev) => {
      const next = prev.filter((s) => s.id !== id);
      updateSongs(next);
      return next;
    });
  }, [updateSongs]);

  const moveSongUp = useCallback(async (id: string) => {
    setSongs((prev) => {
      const idx = prev.findIndex((s) => s.id === id);
      if (idx <= 0) return prev;
      const next = [...prev];
      [next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
      updateSongs(next);
      return next;
    });
  }, [updateSongs]);

  const moveSongDown = useCallback(async (id: string) => {
    setSongs((prev) => {
      const idx = prev.findIndex((s) => s.id === id);
      if (idx < 0 || idx >= prev.length - 1) return prev;
      const next = [...prev];
      [next[idx], next[idx + 1]] = [next[idx + 1], next[idx]];
      updateSongs(next);
      return next;
    });
  }, [updateSongs]);

  return { songs, connectionStatus, addSong, removeSong, moveSongUp, moveSongDown };
}
