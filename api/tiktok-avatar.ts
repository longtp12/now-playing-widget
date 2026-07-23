import type { VercelRequest, VercelResponse } from '@vercel/node';
import { fetchTiktokAvatar } from '../src/server/fetchTiktokAvatar';

/**
 * Thin Vercel serverless wrapper around the shared fetchTiktokAvatar core.
 * Deployed at /api/tiktok-avatar in production.
 *
 * Usage: GET /api/tiktok-avatar?handle=somehandle
 */
export default async function handler(req: VercelRequest, res: VercelResponse) {
  const handle = String(req.query.handle || '').trim();
  const result = await fetchTiktokAvatar(handle);
  if ('error' in result) {
    return res.status(result.status).json({ error: result.error });
  }
  return res.status(200).json(result);
}
