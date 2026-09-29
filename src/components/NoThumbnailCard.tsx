import type { ReactNode } from 'react';
import { motion } from 'framer-motion';
import { BlurredArtBackground } from './BlurredArtBackground';

interface NoThumbnailCardProps {
  readonly backgroundUrl: string | null;
  readonly children: ReactNode;
  /**
   * A number sets a fixed pixel width (matching Up Next / Guest Spotlight's 300px card).
   * 'fit-content' shrink-wraps to the content's width, capped at `maxWidth`.
   * Defaults to 300.
   */
  readonly width?: number | 'fit-content';
  /** Only applies when `width` is 'fit-content'. Defaults to 300. */
  readonly maxWidth?: number;
}

/**
 * Same glass/glow card shell as Up Next / Guest Spotlight (rounded corners,
 * blurred background art, gradient overlay, entrance animation), minus the
 * left-side thumbnail slot — text content fills the full card width instead.
 *
 * Used by Countdown and Stream Banner, neither of which has an
 * image-of-a-thing (album art, avatar) to show.
 */
export function NoThumbnailCard({ backgroundUrl, children, width = 300, maxWidth = 300 }: NoThumbnailCardProps) {
  const hasValidArt = Boolean(backgroundUrl);
  const isFitContent = width === 'fit-content';

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: 8 }}
      transition={{ duration: 0.35, ease: 'easeInOut' }}
      style={{
        width: isFitContent ? undefined : width,
        maxWidth: isFitContent ? maxWidth : undefined,
      }}
      // Column flex containers default to `align-items: stretch`, which would make
      // children stretch to fill a not-yet-determined fit-content width — a circular
      // dependency that collapses layout. items-start breaks that cycle.
      className={`relative flex flex-col justify-center overflow-hidden rounded-xl border border-white/[0.08] px-4 py-3 backdrop-blur-[20px] ${
        isFitContent ? 'w-fit items-start' : 'items-stretch'
      } ${
        hasValidArt
          ? 'bg-[rgba(8,4,18,0.45)]'
          : 'bg-[linear-gradient(135deg,rgba(10,6,24,0.72)_0%,rgba(20,12,44,0.62)_100%)]'
      }`}
    >
      <BlurredArtBackground artUrl={backgroundUrl} hasValidArt={hasValidArt} dimmed />

      <div className="relative z-[2] min-w-0">
        {children}
      </div>
    </motion.div>
  );
}
