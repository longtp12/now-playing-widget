import { useEffect, useRef } from 'react';
import { motion, useMotionValue, useAnimationFrame, AnimatePresence } from 'framer-motion';
import type { RgbColor } from '../hooks/useDominantColor';

interface AlbumArtProps {
  artworkUrl: string | null;
  isPlaying: boolean;
  trackId: string;
  dominantColor: RgbColor | null;
  /** Disc diameter in px. Defaults to 120. */
  size?: number;
}

/**
 * Renders album artwork as a rotating vinyl record.
 *
 * - Rotates continuously at 1 RPM while playing.
 * - Eases to a stop (speed lerps toward 0) when paused/offline.
 * - Shows a generic music-note on a gradient disc when no artwork is available.
 * - Fires a ripple animation outward whenever trackId changes.
 * - Ambient glow blobs pulse behind the disc while playing.
 */
export function AlbumArt({ artworkUrl, isPlaying, trackId, dominantColor, size = 120 }: AlbumArtProps) {
  const rotation = useMotionValue(0);

  // Target RPM: 1 revolution per 8 seconds while playing, 0 when stopped.
  const targetSpeedRef = useRef(isPlaying ? 1 : 0);
  const currentSpeedRef = useRef(isPlaying ? 1 : 0);

  useEffect(() => {
    targetSpeedRef.current = isPlaying ? 1 : 0;
  }, [isPlaying]);

  // Lerp currentSpeed toward targetSpeed each frame — produces a natural ease-out stop.
  useAnimationFrame((_, delta) => {
    const LERP_FACTOR = 0.04;
    currentSpeedRef.current +=
      (targetSpeedRef.current - currentSpeedRef.current) * LERP_FACTOR;

    // 360 degrees per 8000 ms × delta ms × speed multiplier
    const DEGREES_PER_MS = 360 / 8000;
    rotation.set(rotation.get() + DEGREES_PER_MS * delta * currentSpeedRef.current);
  });

  const glowRgb = dominantColor ?? [56, 136, 255];
  const glowColor = `rgba(${glowRgb[0]}, ${glowRgb[1]}, ${glowRgb[2]}, 0.55)`;
  const blobSize = Math.round(size * 1.17);
  const blobSizeLg = Math.round(size * 1.5);

  return (
    <div className="relative flex items-center justify-center" style={{ width: size, height: size }}>
      {/* Ambient pulsing blobs — only rendered while playing */}
      {isPlaying && (
        <>
          <motion.div
            className="absolute rounded-full blur-[20px]"
            style={{ width: blobSize, height: blobSize, background: glowColor }}
            animate={{ scale: [1, 1.3, 1], opacity: [0.35, 0.55, 0.35] }}
            transition={{ duration: 3, repeat: Infinity, ease: 'easeInOut' }}
          />
          <motion.div
            className="absolute rounded-full blur-[32px]"
            style={{ width: blobSizeLg, height: blobSizeLg, background: glowColor }}
            animate={{ scale: [1.1, 1, 1.1], opacity: [0.15, 0.28, 0.15] }}
            transition={{ duration: 4.5, repeat: Infinity, ease: 'easeInOut', delay: 1.2 }}
          />
        </>
      )}

      {/* Ripple ring — one fires and fades each time trackId changes */}
      <AnimatePresence>
        <motion.div
          key={`ripple-${trackId}`}
          className="absolute rounded-full pointer-events-none"
          style={{ border: `2px solid ${glowColor}` }}
          initial={{ width: size * 0.92, height: size * 0.92, opacity: 0.9 }}
          animate={{ width: size * 1.92, height: size * 1.92, opacity: 0 }}
          exit={{}}
          transition={{ duration: 1.4, ease: 'easeOut' }}
        />
      </AnimatePresence>

      {/* Vinyl disc */}
      <motion.div
        className="relative shrink-0 rounded-full"
        style={{
          width: size,
          height: size,
          rotate: rotation,
          boxShadow: `0 0 20px 3px ${glowColor}`,
        }}
      >
        {artworkUrl ? (
          <img
            src={artworkUrl}
            alt="Album artwork"
            className="block size-full rounded-full object-cover"
          />
        ) : (
          <div className="flex size-full items-center justify-center rounded-full bg-[linear-gradient(135deg,#1e3a8a_0%,#0f172a_100%)]" />
        )}

        {/* Vinyl center spindle */}
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center rounded-full">
          <div className="size-3.5 rounded-full border border-white/15 bg-[#0f0a1e]" />
        </div>
      </motion.div>
    </div>
  );
}
