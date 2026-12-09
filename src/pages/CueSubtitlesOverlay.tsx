import { useEffect, useMemo, useRef, useState } from 'react';
import { readObsConnection } from '../lib/cueSheet';
import {
  activeEvents,
  findTrack,
  nextChangeMs,
  shownTracks,
  SUBTITLE_STYLE_RANGES,
  subtitleEventKey as eventKey,
  toSubtitleStyle,
} from '../lib/subtitles';
import { mediaCursorNow, useObs, type MediaStatus } from '../hooks/useObs';
import { useCueRoomClient } from '../hooks/useCueRoomClient';
import { readRoomFromHash } from '../lib/cueRemote';
import { SubtitleCanvas } from '../components/SubtitleCanvas';
import type { CueShow } from '../types/cue';
import type { CueSubtitles, SubtitleEvent, SubtitleStyle } from '../types/subtitles';

/** Tighter than the other overlays: a seek or pause should move the subtitles within a frame or so. */
const MEDIA_POLL_MS = 250;
const DRIFT_MS = 80;

interface OverlayParams {
  track: string | null;
  /** Style set by URL for this overlay only, over the one set in /cue/control. */
  style: Partial<SubtitleStyle>;
  /** Extra offset for this overlay only, on top of the one set in /cue/control. */
  offsetMs: number;
}

function readParams(search: string = window.location.search): OverlayParams {
  const params = new URLSearchParams(search);
  const style: Partial<SubtitleStyle> = {};
  const pos = params.get('pos');
  if (pos === 'top' || pos === 'bottom') style.position = pos;
  const box = params.get('box');
  if (box !== null) style.look = box === '1' ? 'box' : 'outline';
  const size = Number(params.get('size'));
  const { min, max } = SUBTITLE_STYLE_RANGES.sizePx;
  if (params.has('size') && Number.isFinite(size) && size >= min && size <= max) style.sizePx = size;
  const offset = Number(params.get('offset'));
  return {
    track: params.get('track'),
    style,
    offsetMs: Number.isFinite(offset) ? offset : 0,
  };
}

/** What the overlay draws from, whether it reads OBS itself or follows a cue room. */
interface SubtitleFeed {
  /** Why the feed is down, for the browser-source console; null while it works. */
  error: string | null;
  mediaError: string | null;
  media: MediaStatus | null;
  subtitles: CueSubtitles | null;
  show: CueShow | null;
}

/**
 * `/cue/subtitles`: a transparent browser source showing the show video's subtitles, in step
 * with the OBS Media Source, or in a playlist show each song's own subtitle file. The subtitles are ripped and stored in OBS by /cue/control; the
 * video position comes from OBS the same way as for the other cue overlays.
 *
 * URL: `?track=en&pos=bottom&size=48&box=1&offset=0#obsPort=…&obsPassword=…`; the look comes
 * from the style set in /cue/control, and `pos` / `size` / `box` override it for this overlay.
 *
 * With `#room=…` instead (a helper's own OBS), it reads nothing from OBS: the subtitles and
 * the playback position come from the streamer's panel through the remote-helper room.
 */
export function CueSubtitlesOverlay() {
  const [roomId] = useState(() => readRoomFromHash());
  return roomId ? <RoomSubtitles roomId={roomId} /> : <ObsSubtitles />;
}

function ObsSubtitles() {
  const [conn] = useState(() => readObsConnection());
  const { status, error, mediaError, media, subtitles, show } = useObs(conn, {
    subtitles: true,
    mediaPollMs: MEDIA_POLL_MS,
    driftMs: DRIFT_MS,
  });
  return (
    <SubtitlesView
      feed={{ error: status === 'error' ? error : null, mediaError, media, subtitles, show }}
    />
  );
}

/** Follows the streamer's show through the room. Positions arrive over the relay, so `offset` lines them up by ear. */
function RoomSubtitles({ roomId }: { readonly roomId: string }) {
  const { source, subtitles } = useCueRoomClient(roomId, 'Subtitles overlay', { listenOnly: true });
  return (
    <SubtitlesView
      feed={{
        error: source.status === 'error' ? source.error : null,
        mediaError: source.mediaError,
        media: source.media,
        subtitles,
        show: source.show,
      }}
    />
  );
}

function SubtitlesView({ feed }: { readonly feed: SubtitleFeed }) {
  const { error, mediaError, media, subtitles, show } = feed;
  const [params] = useState(() => readParams());

  // Playlist subtitles depend on the song order, so they follow the show's cues.
  const cues = subtitles?.songs ? show?.cues : undefined;
  const track = useMemo(
    () => (subtitles ? findTrack(shownTracks(subtitles, cues), params.track) : null),
    [subtitles, cues, params.track],
  );
  const hidden = useMemo(
    () => new Set(track && subtitles ? (subtitles.hiddenStyles[track.id] ?? []) : []),
    [subtitles, track],
  );
  const offsetMs = (subtitles?.offsetMs ?? 0) + params.offsetMs;
  const style = useMemo(() => ({ ...toSubtitleStyle(subtitles?.style), ...params.style }), [subtitles, params.style]);

  // Nothing is ever written on stream; problems go to the browser-source console instead.
  useEffect(() => {
    if (error) console.warn('[subtitles]', error);
  }, [error]);
  useEffect(() => {
    if (mediaError) console.warn('[subtitles]', mediaError);
  }, [mediaError]);
  useEffect(() => {
    if (subtitles && !track) console.warn(`[subtitles] no track matches ?track=${params.track ?? ''}`);
  }, [subtitles, track, params.track]);

  // Re-render only when the lines on screen change. While playing, a timer sleeps until the
  // next line starts or ends, extrapolating from OBS's last cursor report (re-aimed whenever
  // a poll corrects it); paused, the lines at the cursor stay. Timers, unlike animation
  // frames, keep exact time even when the page isn't being painted.
  const [shown, setShown] = useState<SubtitleEvent[]>([]);
  // What's on screen now, across effect runs (a stop must clear what the last run showed).
  const shownKeyRef = useRef('');
  useEffect(() => {
    const apply = (next: SubtitleEvent[]) => {
      const key = next.map(eventKey).join('\n');
      if (key === shownKeyRef.current) return;
      shownKeyRef.current = key;
      setShown(next);
    };
    if (!media || !track || media.state === 'stopped') {
      apply([]);
      return;
    }
    // A positive offset shows lines later, i.e. reads the subtitles at an earlier video position.
    const cursor = () => mediaCursorNow(media) - offsetMs;
    apply(activeEvents(track.events, cursor(), hidden));
    if (media.state !== 'playing') return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      const next = nextChangeMs(track.events, cursor());
      if (next === null) return;
      timer = setTimeout(() => {
        apply(activeEvents(track.events, cursor(), hidden));
        schedule();
      }, Math.max(0, next - cursor()) + 1);
    };
    schedule();
    return () => clearTimeout(timer);
  }, [media, track, hidden, offsetMs]);

  return (
    <>
      <style>{`html, body { background: transparent !important; }`}</style>
      <div className="fixed inset-0">
        <SubtitleCanvas events={shown} style={style} />
      </div>
    </>
  );
}
