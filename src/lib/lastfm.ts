import type {
  LastFmErrorResponse,
  LastFmSimilarTracksResponse,
  LastFmTopTracksResponse,
} from '../types/lastfm';

const API_BASE = 'https://ws.audioscrobbler.com/2.0/';

export interface SimilarTrack {
  title: string;
  artist: string;
  /** Relevance score, 0–1. */
  match: number;
}

export interface TopTrack {
  title: string;
  artist: string;
  /** 0-based position in the artist's top tracks (0 = most popular). */
  rank: number;
}

export const MISSING_API_KEY_MESSAGE = 'Add VITE_LASTFM_API_KEY to your .env file';

function toArray<T>(raw: T | T[] | undefined): T[] {
  return raw === undefined ? [] : Array.isArray(raw) ? raw : [raw];
}

async function callLastFm<T>(
  params: Record<string, string>,
  signal?: AbortSignal,
): Promise<T | null> {
  const apiKey = import.meta.env.VITE_LASTFM_API_KEY as string | undefined;
  if (!apiKey) throw new Error(MISSING_API_KEY_MESSAGE);

  const url = new URL(API_BASE);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  url.searchParams.set('api_key', apiKey);
  url.searchParams.set('format', 'json');

  const res = await fetch(url.toString(), { signal });
  const data = (await res.json()) as T | LastFmErrorResponse;
  if (typeof data === 'object' && data !== null && 'error' in data) {
    const err = data as LastFmErrorResponse;
    // Error code 6 = "no track/artist found" — treat as empty results, not a hard error
    if (err.error === 6) return null;
    throw new Error(`Last.fm error ${err.error}: ${err.message}`);
  }
  return data as T;
}

/** Last.fm track.getsimilar. Returns [] when Last.fm has no data for the track. */
export async function fetchSimilarTracks(
  title: string,
  artist: string,
  limit = 8,
  signal?: AbortSignal,
): Promise<SimilarTrack[]> {
  const data = await callLastFm<LastFmSimilarTracksResponse>(
    { method: 'track.getsimilar', artist, track: title, limit: String(limit) },
    signal,
  );
  if (!data) return [];
  return toArray(data.similartracks.track).map((t) => ({
    title: t.name,
    artist: t.artist.name,
    match: Number.parseFloat(t.match) || 0,
  }));
}

/** Last.fm artist.gettoptracks. Returns [] when the artist is unknown or has no data. */
export async function fetchArtistTopTracks(
  artist: string,
  limit = 15,
  signal?: AbortSignal,
): Promise<TopTrack[]> {
  const data = await callLastFm<LastFmTopTracksResponse>(
    { method: 'artist.gettoptracks', artist, limit: String(limit), autocorrect: '1' },
    signal,
  );
  if (!data) return [];
  return toArray(data.toptracks.track).map((t, i) => ({
    title: t.name,
    artist: t.artist.name,
    rank: i,
  }));
}
