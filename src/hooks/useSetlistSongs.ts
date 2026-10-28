import { useState, useEffect, useCallback, useRef } from 'react';
import { supabase } from '../lib/supabaseClient';
import type { SetlistSong } from '../types/upnext';

type ConnectionStatus = 'connecting' | 'subscribed' | 'error';

export interface UseSetlistSongsResult {
  songs: SetlistSong[];
  /** Id of the live set list these songs belong to; null until the first fetch lands. */
  listId: number | null;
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

/** The songs and the list they belong to travel together so a write can never mix the two. */
interface ListState {
  listId: number | null;
  songs: SetlistSong[];
}

export function useSetlistSongs(): UseSetlistSongsResult {
  const [{ listId, songs }, setList] = useState<ListState>({ listId: null, songs: [] });
  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>('connecting');
  // Bumped by refresh() to force the realtime-subscription effect below to tear down
  // and recreate the channel — iOS can leave the websocket dead after backgrounding.
  const [reconnectTick, setReconnectTick] = useState(0);
  // The most recent active list id we know of. Realtime handlers compare against this
  // rather than state so an in-flight swap can't make them drop the new list's updates.
  const targetListIdRef = useRef<number | null>(null);

  const fetchList = useCallback(async (id: number) => {
    targetListIdRef.current = id;
    const { data, error } = await supabase
      .from('setlist_songs')
      .select('songs')
      .eq('id', id)
      .single();
    if (error) { console.error('[useSetlistSongs] fetch failed:', error); return; }
    // A newer swap arrived while this was in flight — let that fetch win.
    if (data && targetListIdRef.current === id) setList({ listId: id, songs: data.songs as SetlistSong[] });
  }, []);

  const fetchActive = useCallback(async () => {
    const { data, error } = await supabase
      .from('setlist_active')
      .select('setlist_id')
      .eq('id', 1)
      .single();
    if (error) { console.error('[useSetlistSongs] active list fetch failed:', error); return; }
    if (data) await fetchList(data.setlist_id as number);
  }, [fetchList]);

  // Fetch current songs on mount
  useEffect(() => {
    fetchActive();
  }, [fetchActive]);

  // Subscribe to realtime so overlays update instantly when the control panel writes or swaps lists
  useEffect(() => {
    const channel = supabase
      .channel(`setlist_songs_realtime_${reconnectTick}`)
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'setlist_active' },
        (payload) => {
          fetchList((payload.new as { setlist_id: number }).setlist_id);
        }
      )
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'setlist_songs' },
        (payload) => {
          const row = payload.new as { id: number; songs: SetlistSong[] };
          // Edits to lists that aren't live don't concern this view.
          if (row.id === targetListIdRef.current) setList({ listId: row.id, songs: row.songs });
        }
      )
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') setConnectionStatus('subscribed');
        else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') setConnectionStatus('error');
        else setConnectionStatus('connecting');
      });

    return () => { supabase.removeChannel(channel); };
  }, [reconnectTick, fetchList]);

  const refresh = useCallback(async () => {
    setConnectionStatus('connecting');
    await fetchActive();
    setReconnectTick((t) => t + 1);
  }, [fetchActive]);

  /**
   * Optimistically show `next`, then write the full array back in one update — all
   * mutations go through here. Throws on failure so callers that need to know (e.g.
   * the Done button's log-then-remove sequence) can surface an inline error instead of
   * assuming success. `listId` comes from the same render as the `songs` the caller
   * derived `next` from, so a swap landing mid-edit can't write one list's songs into another.
   */
  const updateSongs = useCallback(async (next: SetlistSong[]) => {
    if (listId === null) throw new Error('Set list not loaded yet');
    setList((prev) => (prev.listId === listId ? { listId, songs: next } : prev));
    const { error } = await supabase
      .from('setlist_songs')
      .update({ songs: next })
      .eq('id', listId);
    if (error) {
      console.error('[useSetlistSongs] update failed:', error);
      throw error;
    }
  }, [listId]);

  const addSong = useCallback(async (song: Omit<SetlistSong, 'id'>) => {
    const next = [...songs, { ...song, id: generateId() }];
    await updateSongs(next);
  }, [songs, updateSongs]);

  const removeSong = useCallback(async (id: string) => {
    const next = songs.filter((s) => s.id !== id);
    await updateSongs(next);
  }, [songs, updateSongs]);

  const moveSongUp = useCallback(async (id: string) => {
    const idx = songs.findIndex((s) => s.id === id);
    if (idx <= 0) return;
    const next = [...songs];
    [next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
    await updateSongs(next);
  }, [songs, updateSongs]);

  const moveSongDown = useCallback(async (id: string) => {
    const idx = songs.findIndex((s) => s.id === id);
    if (idx < 0 || idx >= songs.length - 1) return;
    const next = [...songs];
    [next[idx], next[idx + 1]] = [next[idx + 1], next[idx]];
    await updateSongs(next);
  }, [songs, updateSongs]);
  
  const moveSongFirst = useCallback(async (id: string) => {
  const idx = songs.findIndex((s) => s.id === id);
  if (idx <= 0) return;
  const next = [...songs];
  const [song] = next.splice(idx, 1);
  next.unshift(song);
  await updateSongs(next);
}, [songs, updateSongs]);

  const reorderSongs = useCallback(async (newOrderedIds: string[]) => {
    const songMap = new Map(songs.map((s) => [s.id, s]));
    const next = newOrderedIds.map((id) => songMap.get(id)).filter((s): s is SetlistSong => s !== undefined);
    await updateSongs(next);
  }, [songs, updateSongs]);

  const replaceSongs = useCallback(async (next: SetlistSong[]) => {
    await updateSongs(next);
  }, [updateSongs]);

  const toggleSecret = useCallback(async (id: string) => {
    const next = songs.map((s) =>
      s.id === id ? { ...s, isSecret: !(s.isSecret ?? false) } : s
    );
    await updateSongs(next);
  }, [songs, updateSongs]);

  const setAllSecret = useCallback(async (isSecret: boolean) => {
    const next = songs.map((s) => ({ ...s, isSecret }));
    await updateSongs(next);
  }, [songs, updateSongs]);

  const updateSong = useCallback(async (id: string, updates: Partial<SetlistSong>) => {
    const next = songs.map((s) =>
      s.id === id ? { ...s, ...updates } : s
    );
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
    await updateSongs(next);
  }, [songs, updateSongs]);

  return { songs, listId, connectionStatus, addSong, removeSong, moveSongUp, moveSongDown, moveSongFirst, reorderSongs, replaceSongs, toggleSecret, setAllSecret, updateSong, batchUpdateVideoIds, refresh };
}
