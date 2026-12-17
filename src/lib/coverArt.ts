/**
 * Album covers embedded in song files. A cover is shrunk to a small JPEG and kept as a
 * `data:` URL in the cue's `artUrl`, so the overlays show it with no file server. It is
 * stored with the show in OBS, so it stays small; it is left out of cue sheet exports
 * and of what remote helpers receive (see `withoutEmbeddedArt`).
 */

/** Longest side of a stored cover, in px: sharp on the control panel and the overlays. */
const COVER_SIZE = 256;
const COVER_QUALITY = 0.8;

/** A cover read from a song file rather than a pasted URL. */
export function isEmbeddedArt(url: string | null | undefined): url is string {
  return typeof url === 'string' && url.startsWith('data:image/');
}

/** `artUrl` as an export or a helper sees it: embedded covers dropped. */
export function sharedArtUrl(url: string | null): string | null {
  return isEmbeddedArt(url) ? null : url;
}

/**
 * Turns the base64 cover MediaInfo reports (`Cover_Data`, several joined by " / ") into a
 * small JPEG `data:` URL. Null when there is none or it doesn't decode as an image.
 */
export async function coverThumbnail(base64: string | undefined, mime: string | undefined): Promise<string | null> {
  const first = base64?.split(' / ')[0]?.trim();
  if (!first) return null;
  try {
    const bytes = Uint8Array.from(atob(first), (c) => c.charCodeAt(0));
    const type = mime?.split(' / ')[0]?.trim() || 'image/jpeg';
    const bitmap = await createImageBitmap(new Blob([bytes], { type }));
    try {
      const scale = Math.min(1, COVER_SIZE / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL('image/jpeg', COVER_QUALITY);
    } finally {
      bitmap.close();
    }
  } catch {
    return null;
  }
}
