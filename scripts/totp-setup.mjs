// One-time setup for the control-panel login: generates a TOTP secret (for Google
// Authenticator) and a session-signing secret. Prints them; writes nothing to disk.
//   npm run totp:setup
import { randomBytes } from 'node:crypto';

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function base32Encode(buf) {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

const totpSecret = base32Encode(randomBytes(20));
const sessionSecret = randomBytes(32).toString('base64url');
const uri = `otpauth://totp/${encodeURIComponent('Now Playing Control')}?secret=${totpSecret}&issuer=${encodeURIComponent('Now Playing')}&algorithm=SHA1&digits=6&period=30`;

console.log(`
1. Add the account to Google Authenticator:
   "+" → "Enter a setup key" → Account: Now Playing Control, Key (time based):

   ${totpSecret}

   (or open this URI in a QR generator: ${uri})

2. Add these two environment variables in Vercel
   (Project Settings → Environment Variables, then redeploy) and, to test the
   login locally with \`vercel dev\`, in .env.local. Never prefix them with VITE_.

   TOTP_SECRET=${totpSecret}
   SESSION_SECRET=${sessionSecret}
`);
