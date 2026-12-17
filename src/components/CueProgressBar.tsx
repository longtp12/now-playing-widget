import type { CSSProperties } from 'react';
import { describeChange } from '../lib/ampero';
import { crossfadeOverlapMs, cueLengthMs, formatCueTime } from '../lib/cueSheet';
import type { PlaylistWait } from '../lib/playlistPlayer';
import type { Cue } from '../types/cue';

function percent(part: number, whole: number): string {
  return `${whole > 0 ? Math.min(Math.max((part / whole) * 100, 0), 100) : 0}%`;
}

const SEGMENT_PAST = 'bg-white/25';
const SEGMENT_FUTURE = 'bg-white/10';
const SEGMENT_BLANK = 'bg-white/[0.04]';
// Ampero tone flags on the song bar: purple loads a patch, blue changes the scene.
const TONE_TICK = 'pointer-events-none absolute inset-y-0 left-[var(--x)] w-0.5 -translate-x-1/2';
const TONE_TICK_PATCH = `${TONE_TICK} bg-violet-400`;
const TONE_TICK_SCENE = `${TONE_TICK} bg-sky-400`;

interface CueProgressBarProps {
  readonly cues: Cue[];
  /** The cue playing (or last played), or -1. */
  readonly currentIndex: number;
  /** Position on the show's timeline, or null when nothing is loaded. */
  readonly cursorMs: number | null;
  readonly playing: boolean;
  /** The song played to its end (a playlist waiting on a gap or a break). */
  readonly ended: boolean;
  readonly wait: PlaylistWait | null;
  readonly numbers: (number | null)[];
  /** Length of the show (the video, or the whole playlist). */
  readonly totalMs: number | null;
}

/**
 * Where the show is: the playing song's progress (with its crossfade into the next one
 * shaded, or a gap's countdown), and the whole set as one strip, one segment per cue.
 */
export function CueProgressBar({ cues, currentIndex, cursorMs, playing, ended, wait, numbers, totalMs }: CueProgressBarProps) {
  if (cues.length === 0) return null;
  const cue = cues[currentIndex] as Cue | undefined;
  const lengthMs = cue ? cueLengthMs(cues, currentIndex, totalMs) : 0;
  const elapsedMs = cue && cursorMs !== null ? Math.min(Math.max(cursorMs - cue.startMs, 0), lengthMs) : 0;
  const shownElapsed = ended ? lengthMs : elapsedMs;
  const fadeMs = cue ? crossfadeOverlapMs(cue, cues[currentIndex + 1]) : 0;

  // A gap counts down in its own bar.
  const gapMs = wait?.kind === 'gap' ? (cues[wait.nextIndex - 1]?.next?.ms ?? 0) : 0;
  const gapLeftMs = wait?.kind === 'gap' ? Math.max(0, wait.until - Date.now()) : 0;

  const end = totalMs ?? 0;
  const setDone = cursorMs !== null && end > 0 ? cursorMs / end : 0;

  return (
    <div className="mb-3">
      {cue && (
        <>
          <div
            className="relative h-2.5 overflow-hidden rounded-full bg-white/10"
            role="progressbar"
            aria-label="Song progress"
            aria-valuemin={0}
            aria-valuemax={Math.round(lengthMs / 1000)}
            aria-valuenow={Math.round(shownElapsed / 1000)}
          >
            {fadeMs > 0 && (
              <div
                className="absolute inset-y-0 right-0 bg-amber-400/25"
                style={{ width: percent(fadeMs, lengthMs) }}
                title={`Crossfade into the next song: ${Number((fadeMs / 1000).toFixed(1))} s`}
              />
            )}
            <div
              className={`absolute inset-y-0 left-0 rounded-full transition-[width] duration-300 ease-linear ${
                playing ? 'bg-green-500' : 'bg-[#888]'
              }`}
              style={{ width: percent(shownElapsed, lengthMs) }}
            />
            {cue.ampero?.marks?.map(
              (m) =>
                m.atMs > 0 &&
                m.atMs < lengthMs && (
                  <div
                    key={m.atMs}
                    className={m.patch !== undefined ? TONE_TICK_PATCH : TONE_TICK_SCENE}
                    style={{ '--x': percent(m.atMs, lengthMs) } as CSSProperties}
                    title={`Ampero ${describeChange(m)} at ${formatCueTime(m.atMs)}`}
                  />
                ),
            )}
          </div>
          <div className="mt-1 flex justify-between text-[11px] text-[#666]">
            <span>
              {playing ? 'Playing' : ended ? 'Ended' : 'Paused'} ·{' '}
              <span className="font-mono text-[#888]">
                {formatCueTime(shownElapsed)} / {formatCueTime(lengthMs)}
              </span>
            </span>
            {fadeMs > 0 && (
              <span className="font-mono text-amber-300/80">fade {Number((fadeMs / 1000).toFixed(1))} s</span>
            )}
          </div>
        </>
      )}

      {wait?.kind === 'gap' && gapMs > 0 && (
        <div className="mt-2">
          <div className="mb-1 flex justify-between text-xs text-amber-300">
            <span>{wait.leadIn ? 'Lead-in' : 'Gap'}</span>
            <span className="font-mono">{Math.ceil(gapLeftMs / 1000)} s</span>
          </div>
          <div className="relative h-1.5 overflow-hidden rounded-full bg-white/10" aria-label={wait.leadIn ? 'Lead-in countdown' : 'Gap countdown'} role="progressbar">
            <div
              className="absolute inset-y-0 left-0 rounded-full bg-amber-400 transition-[width] duration-300 ease-linear"
              style={{ width: percent(gapMs - gapLeftMs, gapMs) }}
            />
          </div>
        </div>
      )}

      {/* The whole set: one segment per cue, as long as the cue. */}
      <div className="relative mt-3">
        <div className="flex h-2 gap-px overflow-hidden rounded-sm" aria-hidden="true">
          {cues.map((c, i) => {
            let color = i < currentIndex ? SEGMENT_PAST : SEGMENT_FUTURE;
            if (c.blank) color = SEGMENT_BLANK;
            if (i === currentIndex) color = playing ? 'bg-green-500/70' : 'bg-[#888]';
            return (
              <div
                key={c.trackNumber}
                className={`min-w-[3px] basis-0 ${color}`}
                style={{ flexGrow: Math.max(1, cueLengthMs(cues, i, totalMs)) }}
                title={`${c.blank ? 'Blank' : numbers[i]} · ${c.title || 'Untitled'} (${formatCueTime(cueLengthMs(cues, i, totalMs))})`}
              />
            );
          })}
        </div>
        {cursorMs !== null && end > 0 && (
          <div
            className="pointer-events-none absolute -top-0.5 -bottom-0.5 w-0.5 rounded bg-white transition-[left] duration-300 ease-linear"
            style={{ left: percent(cursorMs, end) }}
          />
        )}
        <div className="mt-1 flex justify-between text-[11px] text-[#666]">
          <span>
            Set · {Math.round(setDone * 100)}%
          </span>
          <span className="font-mono">
            {cursorMs !== null ? formatCueTime(Math.min(cursorMs, end)) : '0:00'} / {formatCueTime(end)}
          </span>
        </div>
      </div>
    </div>
  );
}
