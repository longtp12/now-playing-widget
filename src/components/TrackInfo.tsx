import React from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { useMarqueeOverflow } from '../hooks/useMarqueeOverflow';

interface MarqueeTextProps {
  text: string;
  className?: string;
  style?: React.CSSProperties;
}

/**
 * Renders text that scrolls horizontally if it overflows its container.
 * Duplicates the text to create a seamless infinite loop when marquee is active.
 */
export function MarqueeText({ text, className = '', style }: MarqueeTextProps) {
  const { ref, shouldMarquee } = useMarqueeOverflow(text);

  return (
    <div
      ref={ref}
      className={className}
      style={{ overflow: 'hidden', whiteSpace: 'nowrap', width: '100%', ...style }}
    >
      {shouldMarquee ? (
        // Animate -50% so the second copy lines up perfectly with where the first started
        <motion.span
          style={{ display: 'inline-block', willChange: 'transform' }}
          animate={{ x: ['0%', '-50%'] }}
          transition={{ duration: 10, repeat: Infinity, ease: 'linear', repeatDelay: 1.5 }}
        >
          {text}
          {'    '}
          {text}
          {'    '}
        </motion.span>
      ) : (
        <span>{text}</span>
      )}
    </div>
  );
}

interface TrackInfoProps {
  artist: string;
  title: string;
  album: string;
  trackId: string;
}

/**
 * Displays track title, artist, and album with a crossfade transition
 * when the track changes (keyed by trackId via AnimatePresence).
 */
export function TrackInfo({ artist, title, album, trackId }: TrackInfoProps) {
  return (
    <AnimatePresence mode="wait">
      <motion.div
        key={trackId}
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: -6 }}
        transition={{ duration: 0.35 }}
        style={{ minWidth: 0, flex: 1, display: 'flex', flexDirection: 'column', gap: 4 }}
      >
        <MarqueeText
          text={title}
          className="font-semibold text-white text-sm leading-tight"
          style={{ textShadow: '0 1px 4px rgba(0,0,0,0.7)' }}
        />
        <MarqueeText
          text={artist}
          className="text-xs"
          style={{ color: 'rgba(186, 218, 255, 0.9)', textShadow: '0 1px 4px rgba(0,0,0,0.7)' }}
        />
        <span
          style={{
            fontSize: '0.7rem',
            color: 'rgba(203,213,225,0.9)',
            textShadow: '0 1px 4px rgba(0,0,0,0.7)',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
            display: 'block',
          }}
        >
          {album}
        </span>
      </motion.div>
    </AnimatePresence>
  );
}
