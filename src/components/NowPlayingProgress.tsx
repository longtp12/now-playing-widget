import { useState } from 'react';
import { motion, useMotionValue, useTransform, useAnimationFrame } from 'framer-motion';
import type { RgbColor } from '../hooks/useDominantColor';
import type { NowPlayingTrack } from '../hooks/useLastFmNowPlaying';

interface NowPlayingProgressProps {
  track: NowPlayingTrack;
  /** Track length in ms; the caller only renders the bar when it is known. */
  durationMs: number;
  dominantColor: RgbColor | null;
  /** Show the `m:ss / m:ss` readout under the bar. The compact style hides it. */
  showTime?: boolean;
}

/** Where playback is right now: the last reported position, ticked forward while playing. */
function currentPositionMs(track: NowPlayingTrack, durationMs: number): number {
  const base = track.positionMs ?? 0;
  const ticked =
    track.status === 'playing' && track.positionAt
      ? (Date.now() - track.positionAt) * (track.playbackRate ?? 1)
      : 0;
  return Math.min(Math.max(base + ticked, 0), durationMs);
}

function formatTime(ms: number): string {
  const total = Math.floor(ms / 1000);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

/**
 * Thin progress bar with a glowing fill in the album-art colour.
 *
 * The fill is driven by a motion value written every animation frame, so the bar is
 * smooth without re-rendering React; only the time text re-renders, once a second.
 * The position is derived from the track each frame, so a seek or track change snaps
 * to the new spot instead of animating backwards, and a pause simply stops ticking.
 */
export function NowPlayingProgress({
  track,
  durationMs,
  dominantColor,
  showTime = true,
}: NowPlayingProgressProps) {
  const progress = useMotionValue(currentPositionMs(track, durationMs) / durationMs);
  const width = useTransform(progress, (v) => `${v * 100}%`);
  const [elapsedSec, setElapsedSec] = useState(() => Math.floor(currentPositionMs(track, durationMs) / 1000));

  useAnimationFrame(() => {
    const pos = currentPositionMs(track, durationMs);
    progress.set(pos / durationMs);
    const sec = Math.floor(pos / 1000);
    if (sec !== elapsedSec) setElapsedSec(sec);
  });

  const [r, g, b] = dominantColor ?? [56, 136, 255];

  return (
    <div className="flex w-full flex-col gap-1">
      <div className="relative h-1 w-full rounded-full bg-white/10">
        <motion.div
          className="absolute inset-y-0 left-0 rounded-full"
          style={{ width }}
          animate={{
            backgroundColor: `rgb(${r}, ${g}, ${b})`,
            boxShadow: `0 0 10px 0 rgba(${r}, ${g}, ${b}, 0.7)`,
          }}
          transition={{ duration: 1.8, ease: 'easeInOut' }}
        >
          {/* Light sweep so the fill reads as a gradient whatever colour it is */}
          <div className="absolute inset-0 rounded-full bg-[linear-gradient(90deg,rgba(255,255,255,0)_0%,rgba(255,255,255,0.45)_100%)]" />
          {/* Leading-edge dot */}
          <div className="absolute top-1/2 right-0 size-2 -translate-y-1/2 translate-x-1/2 rounded-full bg-white shadow-[0_0_6px_rgba(255,255,255,0.8)]" />
        </motion.div>
      </div>

      {showTime && (
        <div className="flex justify-between text-[0.65rem] tabular-nums tracking-[0.04em] text-[rgba(148,163,184,0.65)]">
          <span>{formatTime(elapsedSec * 1000)}</span>
          <span>{formatTime(durationMs)}</span>
        </div>
      )}
    </div>
  );
}
