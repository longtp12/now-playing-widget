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
            className="absolute rounded-full"
            style={{
              width: blobSize,
              height: blobSize,
              background: glowColor,
              filter: 'blur(20px)',
            }}
            animate={{ scale: [1, 1.3, 1], opacity: [0.35, 0.55, 0.35] }}
            transition={{ duration: 3, repeat: Infinity, ease: 'easeInOut' }}
          />
          <motion.div
            className="absolute rounded-full"
            style={{
              width: blobSizeLg,
              height: blobSizeLg,
              background: glowColor,
              filter: 'blur(32px)',
            }}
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
        style={{
          width: size,
          height: size,
          borderRadius: '50%',
          rotate: rotation,
          boxShadow: `0 0 20px 3px ${glowColor}`,
          flexShrink: 0,
          position: 'relative',
        }}
      >
        {artworkUrl ? (
          <img
            src={artworkUrl}
            alt="Album artwork"
            style={{
              width: '100%',
              height: '100%',
              borderRadius: '50%',
              objectFit: 'cover',
              display: 'block',
            }}
          />
        ) : (
          <div
            style={{
              width: '100%',
              height: '100%',
              borderRadius: '50%',
              background: 'linear-gradient(135deg, #1e3a8a 0%, #0f172a 100%)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            {/* Generic music note icon */}
            <svg
              width="42"
              height="42"
              viewBox="0 0 24 24"
              fill="rgba(147,197,253,0.75)"
            >
              <path d="M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z" />
            </svg>
          </div>
        )}

        {/* Vinyl center spindle */}
        <div
          style={{
            position: 'absolute',
            inset: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            pointerEvents: 'none',
            borderRadius: '50%',
          }}
        >
          <div
            style={{
              width: 14,
              height: 14,
              borderRadius: '50%',
              background: '#0f0a1e',
              border: '1px solid rgba(255,255,255,0.15)',
            }}
          />
        </div>
      </motion.div>
    </div>
  );
}
