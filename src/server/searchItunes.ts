/**
 * Core iTunes search — shared between the Vercel production handler
 * (api/search.ts) and the Vite dev-server middleware (vite.config.ts), so
 * `npm run dev` behaves identically to the deployed build.
 */

import type { StorefrontCode } from '../shared/storefronts.js';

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
  return Array.isArray(data.results)
    ? data.results.filter((track: ItunesRawResult) => track.kind === 'song')
    : [];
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
    const [primary, alt] = await Promise.all([fetchStorefront(term), fetchStorefront(term, altStorefront)]);
    const seenIds = new Set(primary.map((track) => track.trackId));
    const results = [...primary, ...alt.filter((track) => !seenIds.has(track.trackId))];
    return { resultCount: results.length, results };
  } catch (err) {
    console.error('searchItunes failed:', err instanceof Error ? err.message : err);
    return { error: 'Upstream search failed', status: 502 };
  }
}
