import { useState, useEffect, useRef, useCallback } from 'react';
import type {
  LastFmRecentTracksResponse,
  LastFmErrorResponse,
  LastFmTrack,
} from '../types/lastfm';

const POLL_INTERVAL_MS = 15_000;
const API_BASE = 'https://ws.audioscrobbler.com/2.0/';

/**
 * Last.fm uses a 1×1 grey placeholder image for tracks with no artwork.
 * The URL always contains this MD5 hash — treat any image with it as missing.
 */
const LASTFM_PLACEHOLDER_HASH = '2a96cbd8b46e442fc41c2b86b821562f';

export type PlaybackStatus = 'playing' | 'paused' | 'offline';

export interface NowPlayingTrack {
  /**
   * Stable key combining artist + title. Used as AnimatePresence key so that
   * framer-motion fires enter/exit transitions only when the track actually changes.
   */
  trackId: string;
  artist: string;
  title: string;
  album: string;
  /** Verified non-placeholder artwork URL, or null when artwork is unavailable. */
  artworkUrl: string | null;
  status: PlaybackStatus;
  /** Playback position at the moment the data arrived. Only the extension source provides it. */
  positionMs?: number;
  /** Local `Date.now()` at which `positionMs` was true; the widget ticks forward from here. */
  positionAt?: number;
  /** Track length, or undefined for live streams / sources that don't know it. */
  durationMs?: number;
  /** 1 = normal speed. Used to interpolate the position between updates. */
  playbackRate?: number;
}

export interface UseLastFmNowPlayingResult {
  track: NowPlayingTrack | null;
  isLoading: boolean;
  error: string | null;
}

/** Normalise Last.fm's ambiguous track field (array OR single object) to array. */
function normaliseTracks(raw: LastFmTrack | LastFmTrack[]): LastFmTrack[] {
  return Array.isArray(raw) ? raw : [raw];
}

/**
 * Resolve the best available artwork URL for a track.
 * Returns null if the URL is empty or matches Last.fm's placeholder hash.
 */
function resolveArtworkUrl(track: LastFmTrack): string | null {
  const extralarge =
    track.image.find((img) => img.size === 'extralarge') ??
    track.image[track.image.length - 1];
  const url = extralarge?.['#text'] ?? '';
  if (!url || url.includes(LASTFM_PLACEHOLDER_HASH)) return null;
  return url;
}

/**
 * Polls Last.fm's user.getrecenttracks endpoint every 15 seconds while the
 * browser tab is visible. Polling is automatically paused via the Page
 * Visibility API when the tab is hidden and resumes (with an immediate fetch)
 * when the tab becomes visible again.
 */
export function useLastFmNowPlaying(): UseLastFmNowPlayingResult {
  const apiKey = import.meta.env.VITE_LASTFM_API_KEY as string | undefined;
  const username = import.meta.env.VITE_LASTFM_USERNAME as string | undefined;

  const [track, setTrack] = useState<NowPlayingTrack | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const fetchNowPlaying = useCallback(async () => {
    if (!apiKey || !username) {
      setError('Add VITE_LASTFM_API_KEY and VITE_LASTFM_USERNAME to your .env file');
      setIsLoading(false);
      return;
    }

    // Cancel any previous in-flight request before starting a new one
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const url = new URL(API_BASE);
      url.searchParams.set('method', 'user.getrecenttracks');
      url.searchParams.set('user', username);
      url.searchParams.set('api_key', apiKey);
      url.searchParams.set('format', 'json');
      url.searchParams.set('limit', '1');

      const response = await fetch(url.toString(), { signal: controller.signal });
      const data = (await response.json()) as LastFmRecentTracksResponse | LastFmErrorResponse;

      // Last.fm surfaces errors as JSON with an `error` numeric code
      if ('error' in data) {
        setError(`Last.fm error ${data.error}: ${data.message}`);
        setTrack((prev) => (prev ? { ...prev, status: 'offline' } : null));
        return;
      }

      const tracks = normaliseTracks(data.recenttracks.track);
      const recent = tracks[0];

      if (!recent) {
        setTrack(null);
        setError(null);
        return;
      }

      /**
       * Now-playing detection: Last.fm only adds the `@attr.nowplaying` flag to
       * the most recent track while it is actively being scrobbled. The flag is
       * absent between tracks and after playback stops — treat absence as paused.
       */
      const isNowPlaying = recent['@attr']?.nowplaying === 'true';

      setTrack({
        trackId: `${recent.artist['#text']}::${recent.name}`,
        artist: recent.artist['#text'],
        title: recent.name,
        album: recent.album['#text'],
        artworkUrl: resolveArtworkUrl(recent),
        status: isNowPlaying ? 'playing' : 'paused',
      });
      setError(null);
    } catch (err) {
      if ((err as Error).name === 'AbortError') return; // Intentional cancellation
      setError('Unable to connect to Last.fm');
      setTrack((prev) => (prev ? { ...prev, status: 'offline' } : null));
    } finally {
      setIsLoading(false);
    }
  }, [apiKey, username]);

  useEffect(() => {
    const scheduleNext = () => {
      timerRef.current = setTimeout(() => {
        if (!document.hidden) fetchNowPlaying();
        scheduleNext();
      }, POLL_INTERVAL_MS);
    };

    const handleVisibilityChange = () => {
      if (!document.hidden) {
        // Tab just became visible — fetch immediately then resume schedule
        clearTimeout(timerRef.current!);
        fetchNowPlaying();
        scheduleNext();
      } else {
        // Tab hidden — pause polling to avoid unnecessary API calls
        clearTimeout(timerRef.current!);
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    fetchNowPlaying();
    scheduleNext();

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      clearTimeout(timerRef.current!);
      abortRef.current?.abort();
    };
  }, [fetchNowPlaying]);

  return { track, isLoading, error };
}
