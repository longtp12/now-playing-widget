import type { AmperoTone } from './ampero';

export interface GuestSpotlightState {
  /** Creator's display name. */
  displayName: string | null;
  /** TikTok handle stored WITHOUT the leading "@" — add it back only when displaying. */
  handle: string | null;
  /** Avatar image URL. May be a signed/expiring URL from TikTok's OG tags. */
  avatarUrl: string | null;
}

export interface SetlistSong {
  /** Stable UUID assigned at add-time. */
  id: string;
  title: string;
  artist: string;
  album: string;
  artUrl: string | null;
  /**
   * When true, this song is hidden from the Now Playing and Up Next overlays.
   * Use this to keep a surprise/request song in the list for reordering without
   * it accidentally showing up early on the overlay.
   * Defaults to false — older rows in Supabase that lack this field are treated as false.
   */
  isSecret: boolean;
  /**
   * Three-state YouTube video ID:
   *   undefined  — never attempted / needs attention
   *   string     — resolved (auto or manually entered)
   *   null       — explicitly skipped by the user
   *
   * IMPORTANT: only the YouTube-specific actions (manual edit, Skip, Retry, or first-time
   * auto-resolution) should ever change this field. All other mutations (reorder, toggle
   * secret, edit title/artist/art) must leave it untouched.
   */
  youtubeVideoId?: string | null;
  /** The Hotone Ampero patch and start scene to switch to when this song becomes the current one. */
  ampero?: AmperoTone;
}

/** One archival record of a song being marked "Done" during a stream. */
export interface SongPlayHistoryEntry {
  id: string;
  /** ISO timestamp of when the song was marked Done. */
  playedAt: string;
  title: string;
  artist: string;
  artUrl: string | null;
}

export interface ItunesTrack {
  trackId: number;
  trackName: string;
  artistName: string;
  collectionName: string;
  artworkUrl100: string;
  kind?: string;
  primaryGenreName?: string;
}

export interface ItunesSearchResponse {
  resultCount: number;
  results: ItunesTrack[];
}
