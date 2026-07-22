/**
 * Parses a raw 11-character YouTube video ID or any common YouTube URL format.
 * Supports:
 *   - Raw IDs:                   dQw4w9WgXcQ
 *   - Watch URLs:                https://youtube.com/watch?v=dQw4w9WgXcQ
 *   - Short URLs:                https://youtu.be/dQw4w9WgXcQ
 *   - Embed URLs:                https://youtube.com/embed/dQw4w9WgXcQ
 *   - Shorts URLs:               https://youtube.com/shorts/dQw4w9WgXcQ
 *
 * Returns the 11-character video ID, or null if input cannot be resolved.
 */
export function parseVideoId(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  // Try URL parsing first
  try {
    const url = new URL(trimmed);
    // youtube.com/watch?v=ID
    const v = url.searchParams.get('v');
    if (v && isValidVideoId(v)) return v;
    // youtu.be/ID
    if (url.hostname === 'youtu.be') {
      const id = url.pathname.slice(1).split('?')[0];
      if (isValidVideoId(id)) return id;
    }
    // youtube.com/embed/ID  or  youtube.com/shorts/ID  or  youtube.com/v/ID
    const ytPathRegex = /\/(embed|shorts|v)\/([a-zA-Z0-9_-]{11})/;
    const pathMatch = ytPathRegex.exec(url.pathname);
    if (pathMatch && isValidVideoId(pathMatch[2])) return pathMatch[2];
  } catch {
    // Not a URL — fall through to raw ID check
  }

  // Raw 11-character ID
  if (isValidVideoId(trimmed)) return trimmed;
  return null;
}

/** YouTube video IDs are exactly 11 characters from the base64url alphabet. */
export function isValidVideoId(id: string): boolean {
  return /^[a-zA-Z0-9_-]{11}$/.test(id);
}

const MAX_PLAYLIST_IDS = 50;

/**
 * Builds a watch_videos URL from whatever video IDs are currently set on the songs.
 * Pure — no API calls. Skips songs with undefined or null youtubeVideoId.
 * Returns null if no songs have a resolved ID.
 *
 * NOTE: watch_videos is an undocumented YouTube endpoint for temporary anonymous playlists.
 */
export function buildPlaylistUrl(songs: import('../types/upnext').SetlistSong[]): string | null {
  const ids = songs
    .filter((s) => typeof s.youtubeVideoId === 'string')
    .map((s) => s.youtubeVideoId as string)
    .slice(0, MAX_PLAYLIST_IDS);
  if (ids.length === 0) return null;
  return `https://www.youtube.com/watch_videos?video_ids=${ids.join(',')}`;
}
