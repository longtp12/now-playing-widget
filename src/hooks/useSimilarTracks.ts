import { useState, useEffect, useRef } from 'react';
import type { LastFmSimilarTracksResponse, LastFmErrorResponse } from '../types/lastfm';

const API_BASE = 'https://ws.audioscrobbler.com/2.0/';
const RESULT_LIMIT = 8;

export interface SimilarTrack {
  title: string;
  artist: string;
  /** Relevance score, 0–1. */
  match: number;
}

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
        const url = new URL(API_BASE);
        url.searchParams.set('method', 'track.getsimilar');
        url.searchParams.set('artist', artist);
        url.searchParams.set('track', title);
        url.searchParams.set('api_key', apiKey);
        url.searchParams.set('format', 'json');
        url.searchParams.set('limit', String(RESULT_LIMIT));

        const res = await fetch(url.toString(), { signal: controller.signal });
        const data = (await res.json()) as LastFmSimilarTracksResponse | LastFmErrorResponse;

        if ('error' in data) {
          // Error code 6 = "no track/artist found" — treat as empty results, not a hard error
          if (data.error === 6) {
            setResults([]);
            setError(null);
          } else {
            setError(`Last.fm error ${data.error}: ${data.message}`);
            setResults([]);
          }
          return;
        }

        const raw = data.similartracks.track;
        const tracks = raw === undefined ? [] : Array.isArray(raw) ? raw : [raw];
        setResults(
          tracks.map((t) => ({ title: t.name, artist: t.artist.name, match: parseFloat(t.match) || 0 }))
        );
      } catch (err) {
        if ((err as Error).name === 'AbortError') return;
        console.error('[useSimilarTracks] fetch failed:', err);
        setError('Unable to fetch similar tracks');
        setResults([]);
      } finally {
        setIsLoading(false);
      }
    })();

    return () => controller.abort();
  }, [title, artist, apiKey]);

  return { results, isLoading, error };
}
