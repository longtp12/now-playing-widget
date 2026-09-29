// Stateless signed session cookie: "<expiresAtSeconds>.<hmac>". No server storage needed.
import { createHmac, timingSafeEqual } from 'node:crypto';

export const SESSION_COOKIE = 'np_session';
export const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;

function sign(exp: string, secret: string): string {
  return createHmac('sha256', secret).update(exp).digest('base64url');
}

export function createSessionToken(secret: string, nowMs = Date.now()): string {
  const exp = String(Math.floor(nowMs / 1000) + SESSION_TTL_SECONDS);
  return `${exp}.${sign(exp, secret)}`;
}

export function verifySessionToken(token: string | undefined, secret: string, nowMs = Date.now()): boolean {
  if (!token) return false;
  const [exp, sig, ...rest] = token.split('.');
  if (!exp || !sig || rest.length > 0 || !/^\d+$/.test(exp)) return false;
  const expected = Buffer.from(sign(exp, secret));
  const given = Buffer.from(sig);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return false;
  return Number(exp) > Math.floor(nowMs / 1000);
}

export function readCookie(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() === name) return decodeURIComponent(part.slice(eq + 1).trim());
  }
  return undefined;
}

const COOKIE_ATTRS = 'HttpOnly; Secure; SameSite=Strict; Path=/';

export function sessionCookie(token: string): string {
  return `${SESSION_COOKIE}=${token}; ${COOKIE_ATTRS}; Max-Age=${SESSION_TTL_SECONDS}`;
}

export function clearedSessionCookie(): string {
  return `${SESSION_COOKIE}=; ${COOKIE_ATTRS}; Max-Age=0`;
}
