import { useState, useEffect, useRef } from 'react';
import { fetchSimilarTracks, type SimilarTrack } from '../lib/lastfm';

export type { SimilarTrack };

const RESULT_LIMIT = 8;

interface UseSimilarTracksResult {
  results: SimilarTrack[];
  isLoading: boolean;
  error: string | null;
}

/**
 * Fetches Last.fm's track.getsimilar for a given title+artist. Set either
 * argument to null (e.g. while a modal is closed) to skip fetching and clear
 * results. Re-fetches whenever title or artist changes.
 */
export function useSimilarTracks(title: string | null, artist: string | null): UseSimilarTracksResult {
  const apiKey = import.meta.env.VITE_LASTFM_API_KEY as string | undefined;

  const [results, setResults] = useState<SimilarTrack[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!title || !artist) {
      setResults([]);
      setIsLoading(false);
      setError(null);
      return;
    }
    if (!apiKey) {
      setError('Add VITE_LASTFM_API_KEY to your .env file');
      setResults([]);
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setIsLoading(true);
    setError(null);

    (async () => {
      try {
        setResults(await fetchSimilarTracks(title, artist, RESULT_LIMIT, controller.signal));
      } catch (err) {
        if ((err as Error).name === 'AbortError') return;
        console.error('[useSimilarTracks] fetch failed:', err);
        const message = err instanceof Error ? err.message : '';
        setError(message.startsWith('Last.fm error') ? message : 'Unable to fetch similar tracks');
        setResults([]);
      } finally {
        setIsLoading(false);
      }
    })();

    return () => controller.abort();
  }, [title, artist, apiKey]);

  return { results, isLoading, error };
}
