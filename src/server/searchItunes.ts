/**
 * Core iTunes search — shared between the Vercel production handler
 * (api/search.ts) and the Vite dev-server middleware (vite.config.ts), so
 * `npm run dev` behaves identically to the deployed build.
 */

import type { StorefrontCode } from '../shared/storefronts.js';

interface ItunesRawResult {
  kind?: string;
  trackId?: number;
  trackName?: string;
  artistId?: number;
  artistName?: string;
  [key: string]: unknown;
}

async function fetchItunesJson(url: URL): Promise<unknown[]> {
  const upstream = await fetch(url.toString(), {
    headers: {
      // Vercel's serverless IPs have no User-Agent by default on Node's fetch,
      // which Apple's edge (Akamai) is more likely to rate-limit/403 as bot
      // traffic than a browser-shaped request. This mirrors a real browser.
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0.0.0 Safari/537.36',
      Accept: 'application/json, text/javascript, */*',
    },
  });
  if (!upstream.ok) {
    const body = await upstream.text().catch(() => '');
    console.error(`iTunes search upstream ${upstream.status} ${upstream.statusText}: ${body.slice(0, 500)}`);
    throw new Error(`Upstream search failed with status ${upstream.status}`);
  }
  const data = (await upstream.json()) as { results?: unknown };
  return Array.isArray(data.results) ? data.results : [];
}

const isSong = (r: unknown): r is ItunesRawResult => (r as ItunesRawResult | null)?.kind === 'song';

async function fetchStorefront(term: string, country?: string): Promise<ItunesRawResult[]> {
  const url = new URL('https://itunes.apple.com/search');
  url.searchParams.set('term', term);
  url.searchParams.set('media', 'music');
  url.searchParams.set('entity', 'song');
  url.searchParams.set('limit', '25');
  if (country) url.searchParams.set('country', country);
  return (await fetchItunesJson(url)).filter(isSong);
}

/** Lowercase, strip accents and punctuation, collapse whitespace. */
function normalize(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

const MAX_FALLBACK_ARTISTS = 2;
const MAX_FALLBACK_TRACKS = 10;

/**
 * Apple's search endpoint has stopped returning explicit tracks (it ignores
 * `explicit=Yes` and only serves "cleaned"/non-explicit versions), so a song
 * with no clean edit, such as The 1975's "Somebody Else", never shows up.
 * The lookup endpoint still returns explicit tracks, so when the query names
 * an artist ("somebody else the 1975"), look that artist's songs up and keep
 * the ones whose titles match the rest of the query.
 */
async function fetchArtistTracks(term: string): Promise<ItunesRawResult[]> {
  const query = normalize(term);
  if (!query) return [];

  const artistUrl = new URL('https://itunes.apple.com/search');
  artistUrl.searchParams.set('term', term);
  artistUrl.searchParams.set('media', 'music');
  artistUrl.searchParams.set('entity', 'musicArtist');
  artistUrl.searchParams.set('limit', '5');
  const artists = (await fetchItunesJson(artistUrl)) as ItunesRawResult[];

  // Only artists whose whole name appears in the query, with title words left over.
  const candidates: { artistId: number; titleWords: string[] }[] = [];
  for (const artist of artists) {
    if (candidates.length >= MAX_FALLBACK_ARTISTS) break;
    if (typeof artist.artistId !== 'number' || typeof artist.artistName !== 'string') continue;
    const name = normalize(artist.artistName);
    if (!name || !` ${query} `.includes(` ${name} `)) continue;
    const titleWords = ` ${query} `.replace(` ${name} `, ' ').split(' ').filter(Boolean);
    if (titleWords.length > 0) candidates.push({ artistId: artist.artistId, titleWords });
  }

  const perArtist = await Promise.all(
    candidates.map(async ({ artistId, titleWords }) => {
      const lookupUrl = new URL('https://itunes.apple.com/lookup');
      lookupUrl.searchParams.set('id', String(artistId));
      lookupUrl.searchParams.set('entity', 'song');
      lookupUrl.searchParams.set('limit', '200');
      const songs = (await fetchItunesJson(lookupUrl)).filter(isSong);
      // Every title word must appear in the track name; the last one may be
      // a prefix, since the search runs while the user is still typing.
      const lastWord = titleWords[titleWords.length - 1];
      const fullWords = titleWords.slice(0, -1);
      return songs.filter((song) => {
        const words = normalize(song.trackName ?? '').split(' ');
        return fullWords.every((w) => words.includes(w)) && words.some((w) => w.startsWith(lastWord));
      });
    }),
  );

  // Shortest titles first, so the studio version beats "(Live from ...)".
  return perArtist
    .flat()
    .sort((a, b) => (a.trackName ?? '').length - (b.trackName ?? '').length)
    .slice(0, MAX_FALLBACK_TRACKS);
}

export async function searchItunes(
  term: string,
  altStorefront: StorefrontCode = 'gb',
): Promise<{ resultCount: number; results: ItunesRawResult[] } | { error: string; status: number }> {
  if (!term) {
    return { error: 'term is required', status: 400 };
  }

  try {
    // iTunes infers the storefront from the requester's location when no
    // `country` is given — on Vercel that's a US datacenter, whose search
    // index doesn't match some JP catalog tracks under either script (e.g.
    // ヨルシカ's "ノーチラス" / "Nautilus"). The `gb` storefront reliably
    // indexes both scripts for this catalog, so it's queried alongside the
    // primary storefront by default. Other storefronts (jp, us, etc.) only
    // index some titles/scripts, so they're kept as a manual fallback the
    // caller can opt into when the default search can't find a track.
    const [primary, alt, artistTracks] = await Promise.all([
      fetchStorefront(term),
      fetchStorefront(term, altStorefront),
      // Best effort: a failed artist lookup shouldn't fail the whole search.
      fetchArtistTracks(term).catch((err: unknown) => {
        console.error('searchItunes artist fallback failed:', err instanceof Error ? err.message : err);
        return [];
      }),
    ]);
    // Artist matches go first: the client's ranking is a stable sort, so they
    // stay ahead of covers that tie on the artist-name boost.
    const seenIds = new Set<number | undefined>();
    const results = [...artistTracks, ...primary, ...alt].filter((track) => {
      if (seenIds.has(track.trackId)) return false;
      seenIds.add(track.trackId);
      return true;
    });
    return { resultCount: results.length, results };
  } catch (err) {
    console.error('searchItunes failed:', err instanceof Error ? err.message : err);
    return { error: 'Upstream search failed', status: 502 };
  }
}
