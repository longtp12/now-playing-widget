/**
 * Core iTunes search — shared between the Vercel production handler
 * (api/search.ts) and the Vite dev-server middleware (vite.config.ts), so
 * `npm run dev` behaves identically to the deployed build.
 */

interface ItunesRawResult {
  kind?: string;
  trackId?: number;
  [key: string]: unknown;
}

async function fetchStorefront(term: string, country?: string): Promise<ItunesRawResult[]> {
  const url = new URL('https://itunes.apple.com/search');
  url.searchParams.set('term', term);
  url.searchParams.set('media', 'music');
  url.searchParams.set('entity', 'song');
  url.searchParams.set('limit', '25');
  if (country) url.searchParams.set('country', country);

  const upstream = await fetch(url.toString());
  if (!upstream.ok) throw new Error('Upstream search failed');
  const data = (await upstream.json()) as { results?: unknown };
  return Array.isArray(data.results)
    ? data.results.filter((track: ItunesRawResult) => track.kind === 'song')
    : [];
}

export async function searchItunes(
  term: string,
): Promise<{ resultCount: number; results: ItunesRawResult[] } | { error: string; status: number }> {
  if (!term) {
    return { error: 'term is required', status: 400 };
  }

  try {
    // iTunes infers the storefront from the requester's location when no
    // `country` is given, and some JP tracks (e.g. romanized titles like
    // "Nautilus" for ヨルシカ's "ノーチラス") are only indexed under that
    // romanization in the JP storefront. Query both and merge so results
    // don't depend on where the request happens to be served from.
    const [primary, jp] = await Promise.all([fetchStorefront(term), fetchStorefront(term, 'jp')]);
    const seenIds = new Set(primary.map((track) => track.trackId));
    const results = [...primary, ...jp.filter((track) => !seenIds.has(track.trackId))];
    return { resultCount: results.length, results };
  } catch {
    return { error: 'Upstream search failed', status: 502 };
  }
}
