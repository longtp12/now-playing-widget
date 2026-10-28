import { useState, useEffect, useCallback } from 'react';
import { supabase } from '../lib/supabaseClient';
import type { SetlistSong } from '../types/upnext';

export interface SetlistMeta {
  id: number;
  name: string;
  count: number;
}

export interface UseSetlistsResult {
  lists: SetlistMeta[];
  /** Id of the list the overlays are showing; null until the first fetch lands. */
  activeId: number | null;
  /** Make `id` the live list. The overlays swap as soon as this write lands. */
  switchList: (id: number) => Promise<void>;
  /** Adds a list without making it live. */
  createList: (name: string, songs?: SetlistSong[]) => Promise<void>;
  /** Copies a list's songs (not its play history) into a new list, without making it live. */
  duplicateList: (id: number) => Promise<void>;
  renameList: (id: number, name: string) => Promise<void>;
  /**
   * Deletes a list and its play history. If it's the live list, another list is
   * made live first. Throws when it's the last list.
   */
  deleteList: (id: number) => Promise<void>;
  /** Refetches everything and recreates the realtime subscription (see useSetlistSongs.refresh). */
  refresh: () => Promise<void>;
}

interface ListRow {
  id: number;
  name: string;
  songs: SetlistSong[];
}

/** The list that takes over when `id` is deleted: the next one in order, wrapping to the first. */
export function nextListAfter<T extends { id: number }>(lists: T[], id: number): T | undefined {
  return lists.find((l) => l.id > id) ?? lists.find((l) => l.id !== id);
}

function fail(label: string, error: unknown): never {
  console.error(`[useSetlists] ${label} failed:`, error);
  throw error;
}

/** Management side of the set lists: the control panel uses this, the overlays only need useSetlistSongs. */
export function useSetlists(): UseSetlistsResult {
  const [rows, setRows] = useState<ListRow[]>([]);
  const [activeId, setActiveId] = useState<number | null>(null);
  const [reconnectTick, setReconnectTick] = useState(0);

  const fetchAll = useCallback(async () => {
    const [listsRes, activeRes] = await Promise.all([
      supabase.from('setlist_songs').select('id, name, songs').order('id'),
      supabase.from('setlist_active').select('setlist_id').eq('id', 1).single(),
    ]);
    if (listsRes.error) { console.error('[useSetlists] fetch lists failed:', listsRes.error); return; }
    if (activeRes.error) { console.error('[useSetlists] fetch active failed:', activeRes.error); return; }
    setRows(listsRes.data as ListRow[]);
    setActiveId(activeRes.data.setlist_id as number);
  }, []);

  useEffect(() => {
    fetchAll();
  }, [fetchAll]);

  useEffect(() => {
    const channel = supabase
      .channel(`setlists_realtime_${reconnectTick}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'setlist_songs' },
        (payload) => {
          if (payload.eventType === 'DELETE') {
            const { id } = payload.old as { id: number };
            setRows((prev) => prev.filter((r) => r.id !== id));
            return;
          }
          const row = payload.new as ListRow;
          setRows((prev) => {
            const exists = prev.some((r) => r.id === row.id);
            const next = exists ? prev.map((r) => (r.id === row.id ? row : r)) : [...prev, row];
            return next.sort((a, b) => a.id - b.id);
          });
        }
      )
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'setlist_active' },
        (payload) => setActiveId((payload.new as { setlist_id: number }).setlist_id)
      )
      .subscribe();

    return () => { supabase.removeChannel(channel); };
  }, [reconnectTick]);

  const refresh = useCallback(async () => {
    await fetchAll();
    setReconnectTick((t) => t + 1);
  }, [fetchAll]);

  const switchList = useCallback(async (id: number) => {
    setActiveId(id);
    const { error } = await supabase.from('setlist_active').update({ setlist_id: id }).eq('id', 1);
    if (error) { fetchAll(); fail('switch', error); }
  }, [fetchAll]);

  const createList = useCallback(async (name: string, songs: SetlistSong[] = []) => {
    const { data, error } = await supabase
      .from('setlist_songs')
      .insert({ name, songs })
      .select('id, name, songs')
      .single();
    if (error) fail('create', error);
    const row = data as ListRow;
    setRows((prev) => (prev.some((r) => r.id === row.id) ? prev : [...prev, row].sort((a, b) => a.id - b.id)));
  }, []);

  const duplicateList = useCallback(async (id: number) => {
    const source = rows.find((r) => r.id === id);
    if (!source) return;
    await createList(`${source.name} copy`, source.songs);
  }, [rows, createList]);

  const renameList = useCallback(async (id: number, name: string) => {
    setRows((prev) => prev.map((r) => (r.id === id ? { ...r, name } : r)));
    const { error } = await supabase.from('setlist_songs').update({ name }).eq('id', id);
    if (error) { fetchAll(); fail('rename', error); }
  }, [fetchAll]);

  const deleteList = useCallback(async (id: number) => {
    if (rows.length <= 1) throw new Error('Cannot delete the last set list');
    if (id === activeId) {
      const fallback = nextListAfter(rows, id);
      if (!fallback) throw new Error('No other set list to switch to');
      await switchList(fallback.id);
    }
    const { error } = await supabase.from('setlist_songs').delete().eq('id', id);
    if (error) { fetchAll(); fail('delete', error); }
    setRows((prev) => prev.filter((r) => r.id !== id));
  }, [rows, activeId, switchList, fetchAll]);

  const lists = rows.map((r) => ({ id: r.id, name: r.name, count: r.songs.length }));

  return { lists, activeId, switchList, createList, duplicateList, renameList, deleteList, refresh };
}
