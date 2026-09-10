// Vercel serverless function — proxies iTunes Search API server-side so mobile
// browsers don't hit CORS/ITP/privacy blocks when calling itunes.apple.com directly.
import { searchItunes } from '../src/server/searchItunes.js';
import { isStorefrontCode } from '../src/shared/storefronts.js';

export default async function handler(
  req: { query: Record<string, string | string[] | undefined> },
  res: {
    status(code: number): typeof res;
    json(data: unknown): void;
    setHeader(name: string, value: string): void;
  },
) {
  const term = req.query['term'];
  if (!term || typeof term !== 'string') {
    res.status(400).json({ resultCount: 0, results: [] });
    return;
  }

  const store = req.query['store'];
  const altStorefront = isStorefrontCode(typeof store === 'string' ? store : undefined) ? store : 'gb';

  const result = await searchItunes(term, altStorefront);
  if ('error' in result) {
    res.status(result.status).json({ resultCount: 0, results: [] });
    return;
  }

  res.setHeader('Cache-Control', 's-maxage=60, stale-while-revalidate=300');
  res.json(result);
}
