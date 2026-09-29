import { AnimatePresence, motion } from 'framer-motion';
import { useMarqueeOverflow } from '../hooks/useMarqueeOverflow';

interface MarqueeTextProps {
  text: string;
  className?: string;
}

/**
 * Renders text that scrolls horizontally if it overflows its container.
 * Duplicates the text to create a seamless infinite loop when marquee is active.
 */
export function MarqueeText({ text, className = '' }: MarqueeTextProps) {
  const { ref, shouldMarquee } = useMarqueeOverflow(text);

  return (
    <div
      ref={ref}
      className={`overflow-hidden whitespace-nowrap ${className}`}
    >
      {shouldMarquee ? (
        // Animate -50% so the second copy lines up perfectly with where the first started
        <motion.span
          className="inline-block will-change-transform"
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
        className="flex min-w-0 flex-1 flex-col gap-1"
      >
        <MarqueeText
          text={title}
          className="w-full text-sm leading-tight font-semibold text-white text-shadow-[0_1px_4px_rgba(0,0,0,0.7)]"
        />
        <MarqueeText
          text={artist}
          className="w-full text-xs text-[rgba(186,218,255,0.9)] text-shadow-[0_1px_4px_rgba(0,0,0,0.7)]"
        />
        <span className="block truncate text-[0.7rem] text-[rgba(203,213,225,0.9)] text-shadow-[0_1px_4px_rgba(0,0,0,0.7)]">
          {album}
        </span>
      </motion.div>
    </AnimatePresence>
  );
}
