import { searchTracks } from '../hooks/useTrackSearch';
import { upgradeArtUrl } from './setlistIO';
import type { SetlistSong } from '../types/upnext';

/**
 * Resolves a bare title+artist (e.g. a Last.fm suggestion) to a set list song with
 * clean iTunes metadata and artwork. Falls back to the raw title/artist with no
 * artwork when iTunes has no match or the lookup fails.
 */
export async function resolveToSetlistSong(
  title: string,
  artist: string,
  signal?: AbortSignal,
): Promise<Omit<SetlistSong, 'id'>> {
  const bare = { title, artist, album: '', artUrl: null, isSecret: false };
  try {
    const top = (await searchTracks(`${title} ${artist}`, 'gb', signal))[0];
    if (!top) return bare;
    return {
      title: top.trackName,
      artist: top.artistName,
      album: top.collectionName ?? '',
      artUrl: upgradeArtUrl(top.artworkUrl100),
      isSecret: false,
    };
  } catch {
    return bare;
  }
}
