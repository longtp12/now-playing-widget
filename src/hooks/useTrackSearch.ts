import { useState, useEffect, useRef } from 'react';
import type { ItunesTrack, ItunesSearchResponse } from '../types/upnext';

const ITUNES_ENDPOINT = 'https://itunes.apple.com/search';
const DEBOUNCE_MS = 300;
const DISPLAY_LIMIT = 8;
const FETCH_LIMIT = 25;

interface UseTrackSearchResult {
  results: ItunesTrack[];
  isLoading: boolean;
  error: string | null;
}

/**
 * Boosts results where artistName contains one or more query words so that
 * the "real" artist release ranks above covers and tribute bands.
 * iTunes' original order is preserved as a tiebreaker.
 */
function rankResults(tracks: ItunesTrack[], query: string): ItunesTrack[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return tracks.slice(0, DISPLAY_LIMIT);

  const scored = tracks.map((track) => {
    const artist = track.artistName.toLowerCase();
    const boost = words.filter((w) => artist.includes(w)).length;
    return { track, boost };
  });

  scored.sort((a, b) => b.boost - a.boost);
  return scored.slice(0, DISPLAY_LIMIT).map((s) => s.track);
}

export function useTrackSearch(query: string): UseTrackSearchResult {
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
        const url = new URL(ITUNES_ENDPOINT);
        url.searchParams.set('term', trimmed);
        url.searchParams.set('media', 'music');
        url.searchParams.set('entity', 'song');
        url.searchParams.set('limit', String(FETCH_LIMIT));

        const res = await fetch(url.toString(), { signal: controller.signal });
        if (!res.ok) throw new Error(`iTunes responded with ${res.status}`);

        const data: ItunesSearchResponse = await res.json();
        setResults(rankResults(data.results, trimmed));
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
  }, [query]);

  return { results, isLoading, error };
}
