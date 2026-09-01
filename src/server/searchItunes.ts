/**
 * Core iTunes search — shared between the Vercel production handler
 * (api/search.ts) and the Vite dev-server middleware (vite.config.ts), so
 * `npm run dev` behaves identically to the deployed build.
 */

interface ItunesRawResult {
  kind?: string;
  [key: string]: unknown;
}

export async function searchItunes(
  term: string,
): Promise<{ resultCount: number; results: ItunesRawResult[] } | { error: string; status: number }> {
  if (!term) {
    return { error: 'term is required', status: 400 };
  }

  const url = new URL('https://itunes.apple.com/search');
  url.searchParams.set('term', term);
  url.searchParams.set('media', 'music');
  url.searchParams.set('entity', 'song');
  url.searchParams.set('limit', '25');

  try {
    const upstream = await fetch(url.toString());
    if (!upstream.ok) {
      return { error: 'Upstream search failed', status: 502 };
    }
    const data = await upstream.json();
    const results = Array.isArray(data.results)
      ? data.results.filter((track: ItunesRawResult) => track.kind === 'song')
      : [];
    return { resultCount: results.length, results };
  } catch {
    return { error: 'Upstream search failed', status: 502 };
  }
}
