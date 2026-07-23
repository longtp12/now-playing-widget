/**
 * Core TikTok avatar scraper — shared between the Vercel production handler
 * (api/tiktok-avatar.ts) and the Vite dev-server middleware (vite.config.ts).
 *
 * IMPORTANT: This scraper is unofficial. TikTok's WAF blocks standard
 * browser-like User-Agent strings entirely (returns a JS challenge page).
 * Using a social-crawler UA (Twitterbot) bypasses the WAF and gets SSR HTML,
 * but TikTok serves a generic "Visit TikTok to discover profiles!" page with
 * their own logo — NOT the creator's actual avatar. As a result, this
 * function will almost always return a 404 for bare profile fetches.
 *
 * The manual-paste fallback in the control panel exists specifically for this
 * reason. Re-pasting a fresh avatar URL before each stream is the intended
 * workflow when TikTok doesn't serve real profile data to servers.
 *
 * KNOWN LIMITATION: Fetched avatar URLs (if ever recovered via og:image) are
 * signed/expiring CDN links. Re-running auto-fetch or manually pasting a fresh
 * URL before each stream is the practical workaround.
 *
 * No API key or environment variable is required.
 */

/** CDN/path patterns that identify TikTok's generic placeholder images (not real avatars). */
const GENERIC_TIKTOK_IMAGE_PATTERNS = [
  'tiktok-web-common',
  'ibytedtos.com',
  'poster-square',
  'tiktok-logo',
];

function isGenericTiktokLogo(url: string): boolean {
  return GENERIC_TIKTOK_IMAGE_PATTERNS.some((p) => url.includes(p));
}

export async function fetchTiktokAvatar(
  handle: string,
): Promise<{ avatarUrl: string } | { error: string; status: number }> {
  if (!handle) {
    return { error: 'handle is required', status: 400 };
  }

  try {
    // Use a social-crawler UA — regular browser UAs get TikTok's WAF JS challenge
    // page which contains no meta tags at all. Crawler UAs bypass the WAF but
    // TikTok serves a generic "discover profiles" page instead of real profile data.
    const res = await fetch(`https://www.tiktok.com/@${handle}`, {
      headers: {
        'User-Agent': 'Twitterbot/1.0',
        Accept: 'text/html,application/xhtml+xml',
      },
    });
    const html = await res.text();

    // Extract og:image — simplest reliable anchor when TikTok does serve real data
    const match = /<meta property="og:image" content="([^"]+)"/.exec(html);
    if (match?.[1] && !isGenericTiktokLogo(match[1])) {
      return { avatarUrl: match[1] };
    }

    // TikTok served a generic logo instead of a real avatar — this is the normal
    // case for profile pages. The user should paste the avatar URL manually.
    return { error: 'Could not find a profile-specific avatar (TikTok returned its generic logo). Please paste the avatar URL manually.', status: 404 };
  } catch {
    return { error: 'Failed to fetch profile', status: 500 };
  }
}

