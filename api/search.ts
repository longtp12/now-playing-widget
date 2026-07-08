// Vercel serverless function — proxies iTunes Search API server-side so mobile
// browsers don't hit CORS/ITP/privacy blocks when calling itunes.apple.com directly.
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

  const url = new URL('https://itunes.apple.com/search');
  url.searchParams.set('term', term);
  url.searchParams.set('media', 'music');
  url.searchParams.set('entity', 'song');
  url.searchParams.set('limit', '25');

  try {
    const upstream = await fetch(url.toString());
    if (!upstream.ok) {
      res.status(502).json({ resultCount: 0, results: [] });
      return;
    }
    const data = await upstream.json();
    res.setHeader('Cache-Control', 's-maxage=60, stale-while-revalidate=300');
    res.json(data);
  } catch {
    res.status(502).json({ resultCount: 0, results: [] });
  }
}
