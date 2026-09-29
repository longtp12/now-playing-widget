// POST /api/auth/logout — clears the session cookie.
import { clearedSessionCookie } from '../_lib/session.js';
import type { ApiRequest, ApiResponse } from '../_lib/http.js';

export default function handler(req: ApiRequest, res: ApiResponse) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }
  res.setHeader('Set-Cookie', clearedSessionCookie());
  res.status(200).json({ authenticated: false });
}
