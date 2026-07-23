import { fetchTiktokAvatar } from '../src/server/fetchTiktokAvatar.js';

/**
 * Thin Vercel serverless wrapper around the shared fetchTiktokAvatar core.
 * Deployed at /api/tiktok-avatar in production.
 *
 * Usage: GET /api/tiktok-avatar?handle=somehandle
 */
export default async function handler(
  req: { query: Record<string, string | string[] | undefined> },
  res: {
    status(code: number): typeof res;
    json(data: unknown): void;
  },
) {
  const handle = String(req.query.handle || '').trim();
  const result = await fetchTiktokAvatar(handle);
  if ('error' in result) {
    return res.status(result.status).json({ error: result.error });
  }
  return res.status(200).json(result);
}
