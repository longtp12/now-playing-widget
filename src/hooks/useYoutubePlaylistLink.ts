import { useState, useCallback } from 'react';
import type { SetlistSong } from '../types/upnext';

/**
 * Maximum video IDs to include in a watch_videos URL.
 * URLs with more than ~50 IDs risk exceeding browser URL length limits.
 */
const MAX_PLAYLIST_IDS = 50;

export interface GenerateLinkResult {
  /** The watch_videos URL, or null if no videos could be resolved. */
  url: string | null;
  /** Non-secret songs still missing a video ID after auto-resolution ran. */
  failed: SetlistSong[];
  /** True when the resolved count exceeded MAX_PLAYLIST_IDS and was truncated. */
  tooMany: boolean;
}

export interface UseYoutubePlaylistLinkResult {
  /** True while the batch auto-resolution triggered by the button is in progress. */
  resolving: boolean;
  /** Progress counter for the batch resolution UI (e.g. "Matching 3 of 10 songs…"). */
  resolveProgress: { done: number; total: number } | null;
  /**
   * Resolves any `undefined` songs via YouTube Search in parallel, persists all
   * resolutions in a single atomic write (avoiding stale-closure races), then builds
   * and returns a watch_videos URL from all non-secret songs with a resolved video ID.
   *
   * NOTE: the watch_videos endpoint is undocumented/unofficial and could stop working
   * if Google changes it. This is not a supported public API contract.
   *
   * The resulting playlist is temporary and anonymous — not saved to any YouTube account
   * and auto-deleted by YouTube after a period of inactivity.
   */
  generateLink: (songs: SetlistSong[]) => Promise<GenerateLinkResult>;
}

/** Calls YouTube Data API v3 search for a single song. Returns null on any failure. */
async function fetchVideoIdFromYoutube(song: SetlistSong): Promise<string | null> {
  const apiKey = import.meta.env.VITE_YOUTUBE_API_KEY as string | undefined;
  if (!apiKey) return null;
  const q = encodeURIComponent(`${song.title} ${song.artist}`);
  const url = `https://www.googleapis.com/youtube/v3/search?part=snippet&q=${q}&type=video&maxResults=1&key=${apiKey}`;
  const res = await fetch(url);
  if (!res.ok) return null;
  const data = (await res.json()) as { items?: Array<{ id: { videoId: string } }> };
  return data?.items?.[0]?.id?.videoId ?? null;
}

export function useYoutubePlaylistLink(
  batchUpdateVideoIds: (resolved: { id: string; videoId: string }[]) => Promise<void>,
): UseYoutubePlaylistLinkResult {
  const [resolving, setResolving] = useState(false);
  const [resolveProgress, setResolveProgress] = useState<{ done: number; total: number } | null>(null);

  const generateLink = useCallback(
    async (songs: SetlistSong[]): Promise<GenerateLinkResult> => {
      // Practice playlists include all songs, including secret ones — secrets are only
      // hidden from the live overlay, not from personal practice sessions.
      if (songs.length === 0) return { url: null, failed: [], tooMany: false };

      // Only resolve songs still in the undefined state — resolved and skipped songs are left alone
      const toResolve = songs.filter((s) => s.youtubeVideoId === undefined);

      // locallyResolved: string = found an ID, null = lookup returned nothing or errored
      const locallyResolved = new Map<string, string | null>();

      if (toResolve.length > 0) {
        setResolving(true);
        setResolveProgress({ done: 0, total: toResolve.length });

        // Run all lookups in parallel for speed, tracking progress as each completes
        let done = 0;
        await Promise.all(
          toResolve.map(async (song) => {
            let videoId: string | null = null;
            try {
              videoId = await fetchVideoIdFromYoutube(song);
            } catch {
              // Network error — leave as null in local tracking
            }
            locallyResolved.set(song.id, videoId);
            done++;
            setResolveProgress({ done, total: toResolve.length });
          }),
        );

        // Single atomic write for ALL resolutions — avoids the stale-closure race that
        // occurs when calling updateSong() concurrently (each call closes over the same
        // stale `songs` snapshot and later writes overwrite earlier ones).
        const successes = [...locallyResolved.entries()]
          .filter((entry): entry is [string, string] => entry[1] !== null)
          .map(([id, videoId]) => ({ id, videoId }));
        await batchUpdateVideoIds(successes);

        setResolving(false);
        setResolveProgress(null);
      }

      // Build the playlist using the post-resolution effective video IDs
      const ids: string[] = [];
      const failed: SetlistSong[] = [];

      for (const song of songs) {
        let effectiveVideoId = song.youtubeVideoId;

        // Override with locally-resolved result if this song was processed in this run
        if (locallyResolved.has(song.id)) {
          const resolved = locallyResolved.get(song.id);
          // null from the lookup means we still couldn't find it → treat as undefined
          effectiveVideoId = resolved ?? undefined;
        }

        if (typeof effectiveVideoId === 'string') {
          ids.push(effectiveVideoId);
        } else if (effectiveVideoId === undefined) {
          // Still no ID after attempted resolution — surface as a warning
          failed.push(song);
        }
        // null = explicitly skipped → silently excluded, no warning
      }

      const tooMany = ids.length > MAX_PLAYLIST_IDS;
      const limitedIds = tooMany ? ids.slice(0, MAX_PLAYLIST_IDS) : ids;

      // watch_videos is an undocumented YouTube endpoint for temporary anonymous playlists
      const url =
        limitedIds.length > 0
          ? `https://www.youtube.com/watch_videos?video_ids=${limitedIds.join(',')}`
          : null;

      return { url, failed, tooMany };
    },
    [batchUpdateVideoIds],
  );

  return { resolving, resolveProgress, generateLink };
}

