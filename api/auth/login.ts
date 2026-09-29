// POST /api/auth/login { code } — verifies a Google Authenticator (TOTP) code and, on success,
// sets a 7-day HttpOnly session cookie. Secrets are server-only env vars (never VITE_-prefixed).
import { verifyTotp } from '../_lib/totp.js';
import { createSessionToken, sessionCookie } from '../_lib/session.js';
import { headerValue, type ApiRequest, type ApiResponse } from '../_lib/http.js';

const MAX_FAILURES = 5;
const WINDOW_MS = 15 * 60 * 1000;
// Best-effort only: serverless instances don't share memory. Pair with a Vercel Firewall
// rate-limit rule on this path (see README).
const failures = new Map<string, { count: number; resetAt: number }>();

function clientKey(req: ApiRequest): string {
  return headerValue(req, 'x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
}

export default function handler(req: ApiRequest, res: ApiResponse) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const totpSecret = process.env.TOTP_SECRET;
  const sessionSecret = process.env.SESSION_SECRET;
  if (!totpSecret || !sessionSecret) {
    console.error('[auth/login] TOTP_SECRET or SESSION_SECRET is not set; refusing all logins.');
    res.status(500).json({ error: 'Authentication is not configured' });
    return;
  }

  const key = clientKey(req);
  const now = Date.now();
  const entry = failures.get(key);
  if (entry && entry.resetAt > now && entry.count >= MAX_FAILURES) {
    res.status(429).json({ error: 'Too many attempts. Try again later.' });
    return;
  }

  const body = (typeof req.body === 'object' && req.body !== null ? req.body : {}) as { code?: unknown };
  const code = typeof body.code === 'string' ? body.code.trim() : '';

  let valid = false;
  try {
    valid = verifyTotp(totpSecret, code, now);
  } catch (err) {
    console.error('[auth/login] TOTP_SECRET is not valid base32:', err);
    res.status(500).json({ error: 'Authentication is not configured' });
    return;
  }

  if (!valid) {
    const current = entry && entry.resetAt > now ? entry : { count: 0, resetAt: now + WINDOW_MS };
    current.count += 1;
    failures.set(key, current);
    res.status(401).json({ error: 'Invalid code' });
    return;
  }

  failures.delete(key);
  res.setHeader('Set-Cookie', sessionCookie(createSessionToken(sessionSecret, now)));
  res.status(200).json({ authenticated: true });
}
