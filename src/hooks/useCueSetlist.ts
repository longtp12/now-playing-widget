import { useEffect, useMemo, useReducer, useState } from 'react';
import { cueToSetlistSong, currentCueIndex, readObsConnection } from '../lib/cueSheet';
import { mediaCursorNow, useObs } from './useObs';
import type { NowPlayingTrack } from './useLastFmNowPlaying';
import type { SetlistSong } from '../types/upnext';

export interface UseCueSetlistResult {
  /** Every song cue as a set-list song, in show order. Blank cues aren't songs. */
  songs: SetlistSong[];
  /**
   * Index into `songs` of the latest song to have started (still playing, or followed by
   * a blank); -1 before the first song or with no video.
   */
  currentIndex: number;
  /** The video is in a blank cue: Now Playing hides until the next song. */
  inBlank: boolean;
  /** The current cue as a Now Playing track, or null when nothing is playing. */
  track: NowPlayingTrack | null;
  isLoading: boolean;
  /** Connection problem worth showing on the overlay. */
  error: string | null;
  /** Second line of the Now Playing empty state. */
  emptyHint: string;
}

/**
 * Cue-mode source for the overlays (?mode=cue): follows the OBS show video's cursor
 * through the cue sheet stored in OBS. OBS connection settings come from the URL
 * fragment (#obsPort=…&obsPassword=…).
 */
export function useCueSetlist(): UseCueSetlistResult {
  const [conn] = useState(() => readObsConnection());
  const { status, error, mediaError, media, show, showLoaded } = useObs(conn);
  const cues = useMemo(() => show?.cues ?? [], [show]);
  const songCues = useMemo(() => cues.filter((c) => !c.blank), [cues]);
  const songs = useMemo(() => songCues.map(cueToSetlistSong), [songCues]);

  // Re-render exactly when playback crosses into the next cue, rather than ticking.
  // The timer below only forces a render; the index is re-read from the cursor each render.
  // Boundaries include blanks, so a song ends where the blank after it starts.
  const [, onBoundary] = useReducer((n: number) => n + 1, 0);
  const cueIndex = media && media.state !== 'stopped' ? currentCueIndex(cues, mediaCursorNow(media)) : -1;
  useEffect(() => {
    if (media?.state !== 'playing') return;
    const next = cues[cueIndex + 1];
    if (!next) return;
    const delay = Math.max(0, next.startMs - mediaCursorNow(media)) + 20;
    const id = setTimeout(onBoundary, delay);
    return () => clearTimeout(id);
  }, [media, cues, cueIndex]);

  const inBlank = cueIndex >= 0 && cues[cueIndex].blank;
  const currentIndex = cueIndex < 0 ? -1 : songCues.findLastIndex((c) => c.startMs <= cues[cueIndex].startMs);

  const track = useMemo<NowPlayingTrack | null>(() => {
    if (!media || cueIndex < 0 || cues[cueIndex].blank) return null;
    const cue = cues[cueIndex];
    const end = cues[cueIndex + 1]?.startMs ?? media.durationMs;
    return {
      trackId: `cue-${cue.trackNumber}::${cue.artist}::${cue.title}`,
      artist: cue.artist,
      title: cue.title,
      album: cue.album,
      artworkUrl: cue.artUrl,
      status: media.state === 'playing' ? 'playing' : 'paused',
      positionMs: media.cursorMs - cue.startMs,
      positionAt: media.at,
      durationMs: end !== null && end > cue.startMs ? end - cue.startMs : undefined,
      playbackRate: 1,
    };
  }, [media, cues, cueIndex]);

  const emptyHint = !show
    ? 'No cue sheet loaded — open /cue/control'
    : !show.sourceName
      ? 'Pick the show video in /cue/control'
      : (mediaError ?? 'Waiting for the video…');

  return {
    songs,
    currentIndex,
    inBlank,
    track,
    isLoading: status === 'connecting' && !showLoaded,
    error: status === 'error' ? error : null,
    emptyHint,
  };
}
