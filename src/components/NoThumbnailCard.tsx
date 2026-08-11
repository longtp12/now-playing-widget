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
        position: 'relative',
        borderRadius: 12,
        padding: '12px 16px',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'center',
        // Column flex containers default to `align-items: stretch`, which would make
        // children stretch to fill a not-yet-determined fit-content width — a circular
        // dependency that collapses layout. flex-start breaks that cycle.
        alignItems: isFitContent ? 'flex-start' : 'stretch',
        width: isFitContent ? 'fit-content' : width,
        maxWidth: isFitContent ? maxWidth : undefined,
        background: hasValidArt
          ? 'rgba(8,4,18,0.45)'
          : 'linear-gradient(135deg, rgba(10,6,24,0.72) 0%, rgba(20,12,44,0.62) 100%)',
        backdropFilter: 'blur(20px)',
        WebkitBackdropFilter: 'blur(20px)',
        border: '1px solid rgba(255,255,255,0.08)',
        boxSizing: 'border-box',
        overflow: 'hidden',
      }}
    >
      <BlurredArtBackground artUrl={backgroundUrl} hasValidArt={hasValidArt} dimmed />

      <div
        style={{
          position: 'relative',
          zIndex: 2,
          minWidth: 0,
        }}
      >
        {children}
      </div>
    </motion.div>
  );
}
