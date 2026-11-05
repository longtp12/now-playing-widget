import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { readObsConnection } from '../lib/cueSheet';
import { activeEvents, findTrack, nextChangeMs } from '../lib/subtitles';
import { mediaCursorNow, useObs } from '../hooks/useObs';
import type { SubtitleEvent } from '../types/subtitles';

/** Tighter than the other overlays: a seek or pause should move the subtitles within a frame or so. */
const MEDIA_POLL_MS = 250;
const DRIFT_MS = 80;
const DEFAULT_SIZE_PX = 48;

type Position = 'bottom' | 'top';

interface OverlayParams {
  track: string | null;
  position: Position;
  sizePx: number;
  box: boolean;
  /** Extra offset for this overlay only, on top of the one set in /cue/control. */
  offsetMs: number;
}

function readParams(search: string = window.location.search): OverlayParams {
  const params = new URLSearchParams(search);
  const size = Number(params.get('size'));
  const offset = Number(params.get('offset'));
  return {
    track: params.get('track'),
    position: params.get('pos') === 'top' ? 'top' : 'bottom',
    sizePx: Number.isFinite(size) && size >= 12 && size <= 200 ? size : DEFAULT_SIZE_PX,
    box: params.get('box') === '1',
    offsetMs: Number.isFinite(offset) ? offset : 0,
  };
}

function eventKey(e: SubtitleEvent): string {
  return `${e.startMs}|${e.endMs}|${e.text}`;
}

// Text look: white with a black outline drawn behind the fill, or white on a dark box.
// Sizes scale with --sub-size (set from ?size=).
const OUTLINE_TEXT =
  'text-white [paint-order:stroke_fill] [-webkit-text-stroke:calc(var(--sub-size)*0.14)_#000] drop-shadow-[0_2px_6px_rgba(0,0,0,0.6)]';
const BOX_TEXT = 'rounded-[0.2em] bg-black/70 px-[0.4em] py-[0.08em] text-white [box-decoration-break:clone]';

const SLOT_POSITION: Record<Position, string> = {
  bottom: 'bottom-[7%] justify-end',
  top: 'top-[5%] justify-start',
};

function SubtitleSlot({ events, position, box }: { readonly events: SubtitleEvent[]; readonly position: Position; readonly box: boolean }) {
  return (
    <div className={`absolute inset-x-[6%] flex flex-col items-center gap-[0.25em] ${SLOT_POSITION[position]}`}>
      {/* Fade in only: a line leaves the moment it ends, without waiting on an exit animation. */}
      {events.map((e) => (
        <div
          key={eventKey(e)}
          className="max-w-full text-center leading-[1.3] font-bold whitespace-pre-line transition-opacity duration-100 starting:opacity-0"
        >
          <span className={box ? BOX_TEXT : OUTLINE_TEXT}>{e.text}</span>
        </div>
      ))}
    </div>
  );
}

/**
 * `/cue/subtitles`: a transparent browser source showing the show video's subtitles, in step
 * with the OBS Media Source. The subtitles are ripped and stored in OBS by /cue/control; the
 * video position comes from OBS the same way as for the other cue overlays.
 *
 * URL: `?track=en&pos=bottom&size=48&box=1&offset=0#obsPort=…&obsPassword=…`
 */
export function CueSubtitlesOverlay() {
  const [conn] = useState(() => readObsConnection());
  const [params] = useState(() => readParams());
  const { status, error, mediaError, media, subtitles } = useObs(conn, {
    subtitles: true,
    mediaPollMs: MEDIA_POLL_MS,
    driftMs: DRIFT_MS,
  });

  const track = useMemo(() => (subtitles ? findTrack(subtitles.tracks, params.track) : null), [subtitles, params.track]);
  const hidden = useMemo(
    () => new Set(track && subtitles ? (subtitles.hiddenStyles[track.id] ?? []) : []),
    [subtitles, track],
  );
  const offsetMs = (subtitles?.offsetMs ?? 0) + params.offsetMs;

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

  const flip = params.position === 'top';
  const top = shown.filter((e) => e.top !== flip);
  const bottom = shown.filter((e) => e.top === flip);

  return (
    <>
      <style>{`html, body { background: transparent !important; }`}</style>
      <div
        className="fixed inset-0 overflow-hidden text-[length:var(--sub-size)]"
        style={{ '--sub-size': `${params.sizePx}px` } as CSSProperties}
      >
        <SubtitleSlot events={top} position="top" box={params.box} />
        <SubtitleSlot events={bottom} position="bottom" box={params.box} />
      </div>
    </>
  );
}
