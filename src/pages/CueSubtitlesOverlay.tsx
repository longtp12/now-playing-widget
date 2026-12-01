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
import { mediaCursorNow, useObs } from '../hooks/useObs';
import { SubtitleCanvas } from '../components/SubtitleCanvas';
import type { SubtitleEvent, SubtitleStyle } from '../types/subtitles';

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

/**
 * `/cue/subtitles`: a transparent browser source showing the show video's subtitles, in step
 * with the OBS Media Source, or in a playlist show each song's own subtitle file. The subtitles are ripped and stored in OBS by /cue/control; the
 * video position comes from OBS the same way as for the other cue overlays.
 *
 * URL: `?track=en&pos=bottom&size=48&box=1&offset=0#obsPort=…&obsPassword=…`; the look comes
 * from the style set in /cue/control, and `pos` / `size` / `box` override it for this overlay.
 */
export function CueSubtitlesOverlay() {
  const [conn] = useState(() => readObsConnection());
  const [params] = useState(() => readParams());
  const { status, error, mediaError, media, subtitles, show } = useObs(conn, {
    subtitles: true,
    mediaPollMs: MEDIA_POLL_MS,
    driftMs: DRIFT_MS,
  });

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
    if (status === 'error' && error) console.warn('[subtitles]', error);
  }, [status, error]);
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
