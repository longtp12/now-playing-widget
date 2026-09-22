import { useCallback } from 'react';
import { supabase } from '../lib/supabaseClient';
import type { SetlistSong, SongPlayHistoryEntry } from '../types/upnext';

interface SongPlayHistoryRow {
  id: string;
  played_at: string;
  title: string;
  artist: string;
  art_url: string | null;
}

function rowToEntry(row: SongPlayHistoryRow): SongPlayHistoryEntry {
  return { id: row.id, playedAt: row.played_at, title: row.title, artist: row.artist, artUrl: row.art_url };
}

export interface UseSongHistoryResult {
  /**
   * Logs one song as played, right now. This is the entire history-logging
   * mechanism: each call is an independent, timestamped record of that one
   * song being played, triggered by clicking Done on that specific row.
   * There is no separate "save the whole session" step — history is just the
   * accumulation of these per-song inserts over time. Throws on failure so
   * the caller (the Done button handler) can surface an inline error instead
   * of silently proceeding to remove the song from the active set list.
   */
  logSongPlayed: (song: SetlistSong) => Promise<void>;
  /** Fetches recent history, most recent play first. Throws on failure. */
  getHistory: (limit?: number) => Promise<SongPlayHistoryEntry[]>;
}

export function useSongHistory(): UseSongHistoryResult {
  const logSongPlayed = useCallback(async (song: SetlistSong) => {
    const { error } = await supabase
      .from('song_play_history')
      .insert({ title: song.title, artist: song.artist, art_url: song.artUrl });
    if (error) {
      console.error('[useSongHistory] insert failed:', error);
      throw error;
    }
  }, []);

  const getHistory = useCallback(async (limit = 300): Promise<SongPlayHistoryEntry[]> => {
    const { data, error } = await supabase
      .from('song_play_history')
      .select('id, played_at, title, artist, art_url')
      .order('played_at', { ascending: false })
      .limit(limit);
    if (error) {
      console.error('[useSongHistory] fetch failed:', error);
      throw error;
    }
    return (data as SongPlayHistoryRow[]).map(rowToEntry);
  }, []);

  return { logSongPlayed, getHistory };
}
