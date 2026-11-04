import { useEffect, useMemo, useReducer, useState } from 'react';
import { cueToSetlistSong, currentCueIndex, readObsConnection } from '../lib/cueSheet';
import { mediaCursorNow, useObs } from './useObs';
import type { NowPlayingTrack } from './useLastFmNowPlaying';
import type { SetlistSong } from '../types/upnext';

export interface UseCueSetlistResult {
  /** Every cue as a set-list song, in show order. */
  songs: SetlistSong[];
  /** Index into `songs` of the song playing now; -1 before the first cue or with no video. */
  currentIndex: number;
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
  const songs = useMemo(() => cues.map(cueToSetlistSong), [cues]);

  // Re-render exactly when playback crosses into the next cue, rather than ticking.
  // The timer below only forces a render; the index is re-read from the cursor each render.
  const [, onBoundary] = useReducer((n: number) => n + 1, 0);
  const currentIndex =
    media && media.state !== 'stopped' ? currentCueIndex(cues, mediaCursorNow(media)) : -1;
  useEffect(() => {
    if (media?.state !== 'playing') return;
    const next = cues[currentIndex + 1];
    if (!next) return;
    const delay = Math.max(0, next.startMs - mediaCursorNow(media)) + 20;
    const id = setTimeout(onBoundary, delay);
    return () => clearTimeout(id);
  }, [media, cues, currentIndex]);

  const track = useMemo<NowPlayingTrack | null>(() => {
    if (!media || currentIndex < 0) return null;
    const cue = cues[currentIndex];
    const end = cues[currentIndex + 1]?.startMs ?? media.durationMs;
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
  }, [media, cues, currentIndex]);

  const emptyHint = !show
    ? 'No cue sheet loaded — open /cue/control'
    : !show.sourceName
      ? 'Pick the show video in /cue/control'
      : (mediaError ?? 'Waiting for the video…');

  return {
    songs,
    currentIndex,
    track,
    isLoading: status === 'connecting' && !showLoaded,
    error: status === 'error' ? error : null,
    emptyHint,
  };
}
