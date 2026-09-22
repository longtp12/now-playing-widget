import type { SetlistSong } from '../types/upnext';

/** Replace iTunes' 100x100 thumbnail with 600x600 for higher-res artwork. */
export function upgradeArtUrl(url: string): string {
  return url.replace('100x100', '600x600');
}

/**
 * Returns only the songs that are not marked as secret.
 * Both overlay components use this before indexing so the filtering
 * logic lives in exactly one place.
 *
 * Example: [SongA(secret), SongB, SongC] → [SongB, SongC]
 * Now Playing then shows [0] = SongB, Up Next shows [1] = SongC.
 */
export function getVisibleSongs(songs: SetlistSong[]): SetlistSong[] {
  return songs.filter((s) => !(s.isSecret ?? false));
}

/** UUID fallback for non-secure contexts (HTTP on mobile LAN, older Safari). */
function generateId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = Math.trunc(Math.random() * 16);
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

/**
 * Downloads the current set list as a JSON file named `setlist-YYYY-MM-DD.json`.
 * An empty list exports as `[]`, not an error.
 * Supports reusing set lists across sessions.
 */
export function exportSetlist(songs: SetlistSong[]): void {
  const json = JSON.stringify(songs, null, 2);
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const date = new Date().toISOString().slice(0, 10); // YYYY-MM-DD
  const a = document.createElement('a');
  a.href = url;
  a.download = `setlist-${date}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/** Extracts a youtubeVideoId entry for spreading into a SetlistSong, if present. */
function youtubeVideoIdField(raw: Record<string, unknown>): { youtubeVideoId?: string | null } {
  if (typeof raw.youtubeVideoId === 'string') return { youtubeVideoId: raw.youtubeVideoId };
  if (raw.youtubeVideoId === null) return { youtubeVideoId: null };
  return {};
}

/**
 * Reads and validates a JSON file, returning a `SetlistSong[]`.
 * Generates a fresh `id` for any entry missing one; defaults `artUrl` to `null` if missing.
 * Extra/unknown fields are ignored — only known fields are read.
 * Throws with a user-visible message if the file is corrupted or fails validation.
 */
export async function importSetlist(file: File): Promise<SetlistSong[]> {
  let text: string;
  try {
    text = await file.text();
  } catch {
    throw new Error("This doesn't look like a valid set list file");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("This doesn't look like a valid set list file");
  }
  if (!Array.isArray(parsed)) {
    throw new Error("This doesn't look like a valid set list file");
  }
  const songs: SetlistSong[] = [];
  for (const item of parsed) {
    if (
      typeof item !== 'object' ||
      item === null ||
      typeof (item as Record<string, unknown>).title !== 'string' ||
      typeof (item as Record<string, unknown>).artist !== 'string'
    ) {
      throw new Error("This doesn't look like a valid set list file");
    }
    const raw = item as Record<string, unknown>;
    songs.push({
      id: typeof raw.id === 'string' ? raw.id : generateId(),
      title: raw.title as string,
      artist: raw.artist as string,
      album: typeof raw.album === 'string' ? raw.album : '',
      artUrl: typeof raw.artUrl === 'string' ? raw.artUrl : null,
      // Older exports won't have isSecret — default to false so they aren't hidden
      isSecret: typeof raw.isSecret === 'boolean' ? raw.isSecret : false,
      // Preserve resolved/skipped YouTube video IDs from exported files;
      // undefined (missing) means "not yet attempted" which is the correct default for new songs
      ...youtubeVideoIdField(raw),
    });
  }
  return songs;
}

/**
 * Appends imported songs to the end of the current list, regenerating a fresh `id` for every
 * imported song to guarantee no collisions with songs already in the list.
 *
 * Supports reusing set lists across sessions:
 *   - "Overwrite" → call `updateSongs(importedSongs)` directly
 *   - "Add to existing" → call `updateSongs(mergeSongLists(currentSongs, importedSongs))`
 */
export function mergeSongLists(current: SetlistSong[], imported: SetlistSong[]): SetlistSong[] {
  const freshImported = imported.map((s) => ({ ...s, id: generateId() }));
  return [...current, ...freshImported];
}
