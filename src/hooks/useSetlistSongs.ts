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
  moveSongFirst: (id: string) => Promise<void>;
  reorderSongs: (newOrderedIds: string[]) => Promise<void>;
  /** Replace the entire list (optimistic local update + Supabase sync). Used by import. */
  replaceSongs: (next: SetlistSong[]) => Promise<void>;
  /** Flip the isSecret flag on a single song without changing its position. */
  toggleSecret: (id: string) => Promise<void>;
  /** Set the isSecret flag on every song at once. */
  setAllSecret: (isSecret: boolean) => Promise<void>;
  /** Merge partial field updates into a single song (title, artist, artUrl, etc.). */
  updateSong: (id: string, updates: Partial<SetlistSong>) => Promise<void>;
  /**
   * Apply multiple youtubeVideoId resolutions atomically in one Supabase write.
   * Avoids the stale-closure race that occurs when calling updateSong concurrently.
   */
  batchUpdateVideoIds: (resolved: { id: string; videoId: string }[]) => Promise<void>;
  /**
   * Re-fetches the list and recreates the realtime subscription. iOS backgrounds
   * the PWA's websocket without always reconnecting it on resume, which otherwise
   * requires a full app restart to see changes made from another device again.
   */
  refresh: () => Promise<void>;
}

/** UUID fallback for non-secure contexts (HTTP on mobile LAN, older Safari). */
function generateId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

export function useSetlistSongs(): UseSetlistSongsResult {
  const [songs, setSongs] = useState<SetlistSong[]>([]);
  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>('connecting');
  // Bumped by refresh() to force the realtime-subscription effect below to tear down
  // and recreate the channel — iOS can leave the websocket dead after backgrounding.
  const [reconnectTick, setReconnectTick] = useState(0);

  const fetchSongs = useCallback(async () => {
    const { data, error } = await supabase
      .from('setlist_songs')
      .select('songs')
      .eq('id', 1)
      .single();
    if (error) { console.error('[useSetlistSongs] fetch failed:', error); return; }
    if (data) setSongs(data.songs as SetlistSong[]);
  }, []);

  // Fetch current songs on mount
  useEffect(() => {
    fetchSongs();
  }, [fetchSongs]);

  // Subscribe to realtime so overlays update instantly when the control panel writes
  useEffect(() => {
    const channel = supabase
      .channel(`setlist_songs_realtime_${reconnectTick}`)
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
  }, [reconnectTick]);

  const refresh = useCallback(async () => {
    setConnectionStatus('connecting');
    await fetchSongs();
    setReconnectTick((t) => t + 1);
  }, [fetchSongs]);

  /**
   * Write the full array back in one update — all mutations go through here.
   * Throws on failure so callers that need to know (e.g. the Done button's
   * log-then-remove sequence) can surface an inline error instead of assuming success.
   */
  const updateSongs = useCallback(async (next: SetlistSong[]) => {
    const { error } = await supabase
      .from('setlist_songs')
      .update({ songs: next })
      .eq('id', 1);
    if (error) {
      console.error('[useSetlistSongs] update failed:', error);
      throw error;
    }
  }, []);

  const addSong = useCallback(async (song: Omit<SetlistSong, 'id'>) => {
    const next = [...songs, { ...song, id: generateId() }];
    setSongs(next);
    await updateSongs(next);
  }, [songs, updateSongs]);

  const removeSong = useCallback(async (id: string) => {
    const next = songs.filter((s) => s.id !== id);
    setSongs(next);
    await updateSongs(next);
  }, [songs, updateSongs]);

  const moveSongUp = useCallback(async (id: string) => {
    const idx = songs.findIndex((s) => s.id === id);
    if (idx <= 0) return;
    const next = [...songs];
    [next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
    setSongs(next);
    await updateSongs(next);
  }, [songs, updateSongs]);

  const moveSongDown = useCallback(async (id: string) => {
    const idx = songs.findIndex((s) => s.id === id);
    if (idx < 0 || idx >= songs.length - 1) return;
    const next = [...songs];
    [next[idx], next[idx + 1]] = [next[idx + 1], next[idx]];
    setSongs(next);
    await updateSongs(next);
  }, [songs, updateSongs]);
  
  const moveSongFirst = useCallback(async (id: string) => {
  const idx = songs.findIndex((s) => s.id === id);
  if (idx <= 0) return;
  const next = [...songs];
  const [song] = next.splice(idx, 1);
  next.unshift(song);
  setSongs(next);
  await updateSongs(next);
}, [songs, updateSongs]);

  const reorderSongs = useCallback(async (newOrderedIds: string[]) => {
    const songMap = new Map(songs.map((s) => [s.id, s]));
    const next = newOrderedIds.map((id) => songMap.get(id)).filter((s): s is SetlistSong => s !== undefined);
    setSongs(next);
    await updateSongs(next);
  }, [songs, updateSongs]);

  const replaceSongs = useCallback(async (next: SetlistSong[]) => {
    setSongs(next);
    await updateSongs(next);
  }, [updateSongs]);

  const toggleSecret = useCallback(async (id: string) => {
    const next = songs.map((s) =>
      s.id === id ? { ...s, isSecret: !(s.isSecret ?? false) } : s
    );
    setSongs(next);
    await updateSongs(next);
  }, [songs, updateSongs]);

  const setAllSecret = useCallback(async (isSecret: boolean) => {
    const next = songs.map((s) => ({ ...s, isSecret }));
    setSongs(next);
    await updateSongs(next);
  }, [songs, updateSongs]);

  const updateSong = useCallback(async (id: string, updates: Partial<SetlistSong>) => {
    const next = songs.map((s) =>
      s.id === id ? { ...s, ...updates } : s
    );
    setSongs(next);
    await updateSongs(next);
  }, [songs, updateSongs]);

  /**
   * Applies multiple youtubeVideoId resolutions in a single atomic update.
   * Use this instead of calling updateSong in a loop — concurrent updateSong calls
   * all close over the same stale `songs` snapshot and will overwrite each other.
   */
  const batchUpdateVideoIds = useCallback(async (resolved: { id: string; videoId: string }[]) => {
    if (resolved.length === 0) return;
    const resolvedMap = new Map(resolved.map((r) => [r.id, r.videoId]));
    const next = songs.map((s) =>
      resolvedMap.has(s.id) ? { ...s, youtubeVideoId: resolvedMap.get(s.id) } : s
    );
    setSongs(next);
    await updateSongs(next);
  }, [songs, updateSongs]);

  return { songs, connectionStatus, addSong, removeSong, moveSongUp, moveSongDown, moveSongFirst, reorderSongs, replaceSongs, toggleSecret, setAllSecret, updateSong, batchUpdateVideoIds, refresh };
}
