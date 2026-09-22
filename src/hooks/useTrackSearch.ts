import { useState, useEffect, useRef } from 'react';
import type { ItunesTrack, ItunesSearchResponse } from '../types/upnext';
import type { StorefrontCode } from '../shared/storefronts';

const SEARCH_ENDPOINT = '/api/search';
const DEBOUNCE_MS = 300;
const DISPLAY_LIMIT = 8;
// const FETCH_LIMIT = 25;

interface UseTrackSearchResult {
  results: ItunesTrack[];
  isLoading: boolean;
  error: string | null;
}

const JAPANESE_GENRE_RE = /japan|anime|j-?pop/i;
// Hiragana, Katakana, and CJK ideograph ranges.
const JAPANESE_SCRIPT_RE = /[぀-ヿ㐀-鿿]/;

/** True if a track looks Japanese by genre tag or by script in its text fields. */
function isJapaneseTrack(track: ItunesTrack): boolean {
  if (track.primaryGenreName && JAPANESE_GENRE_RE.test(track.primaryGenreName)) return true;
  return JAPANESE_SCRIPT_RE.test(`${track.trackName} ${track.artistName} ${track.collectionName}`);
}

/**
 * Boosts results where artistName contains one or more query words so that
 * the "real" artist release ranks above covers and tribute bands, then
 * prioritizes Japanese tracks (the most commonly searched-for) as a
 * tiebreaker within the same artist-match tier. iTunes' original order is
 * preserved as the final tiebreaker.
 */
function rankResults(tracks: ItunesTrack[], query: string): ItunesTrack[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return tracks.slice(0, DISPLAY_LIMIT);

  const scored = tracks.map((track) => {
    const artist = track.artistName.toLowerCase();
    const boost = words.filter((w) => artist.includes(w)).length;
    return { track, boost, isJapanese: isJapaneseTrack(track) };
  });

  scored.sort((a, b) => b.boost - a.boost || Number(b.isJapanese) - Number(a.isJapanese));
  return scored.slice(0, DISPLAY_LIMIT).map((s) => s.track);
}

export type SearchStore = StorefrontCode;

/**
 * The same fetch-and-rank flow useTrackSearch uses, exposed as a standalone
 * async call for one-off resolutions (e.g. resolving a Last.fm suggestion to
 * clean iTunes art/metadata) where a debounced hook doesn't fit.
 */
export async function searchTracks(
  term: string,
  store: SearchStore = 'gb',
  signal?: AbortSignal,
): Promise<ItunesTrack[]> {
  const params = new URLSearchParams({ term });
  if (store !== 'gb') params.set('store', store);
  const res = await fetch(`${SEARCH_ENDPOINT}?${params}`, { signal });
  if (!res.ok) throw new Error(`Search responded with ${res.status}`);
  const data: ItunesSearchResponse = await res.json();
  return rankResults(data.results, term);
}

export function useTrackSearch(query: string, store: SearchStore = 'gb'): UseTrackSearchResult {
  const [results, setResults] = useState<ItunesTrack[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      setResults([]);
      setIsLoading(false);
      setError(null);
      return;
    }

    const timer = setTimeout(async () => {
      // Cancel any in-flight request
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setIsLoading(true);
      setError(null);

      try {
        setResults(await searchTracks(trimmed, store, controller.signal));
      } catch (err) {
        if ((err as DOMException).name === 'AbortError') return;
        console.error('[useTrackSearch] fetch failed:', err);
        setError('Search failed. Please try again.');
        setResults([]);
      } finally {
        setIsLoading(false);
      }
    }, DEBOUNCE_MS);

    return () => {
      clearTimeout(timer);
      abortRef.current?.abort();
    };
  }, [query, store]);

  return { results, isLoading, error };
}
