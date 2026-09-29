// GET /api/auth/session — tells the control pages whether the session cookie is still valid.
import { SESSION_COOKIE, readCookie, verifySessionToken } from '../_lib/session.js';
import { headerValue, type ApiRequest, type ApiResponse } from '../_lib/http.js';

export default function handler(req: ApiRequest, res: ApiResponse) {
  res.setHeader('Cache-Control', 'no-store');
  const secret = process.env.SESSION_SECRET;
  if (!secret) {
    console.error('[auth/session] SESSION_SECRET is not set; treating everyone as signed out.');
    res.status(200).json({ authenticated: false });
    return;
  }
  const token = readCookie(headerValue(req, 'cookie'), SESSION_COOKIE);
  res.status(200).json({ authenticated: verifySessionToken(token, secret) });
}
