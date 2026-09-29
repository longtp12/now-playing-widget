import { Fragment } from 'react';
import { motion } from 'framer-motion';
import { useMarqueeOverflow } from '../hooks/useMarqueeOverflow';
import type { SetlistSong } from '../types/upnext';

interface QueueStripProps {
  /** Full list of visible (non-secret) setlist songs, in set-list order. */
  songs: SetlistSong[];
  /**
   * Number of entries at the front of `songs` already shown by the cards
   * above (Now Playing + Up Next) and therefore skipped here. Defaults to 2,
   * the common case where both cards read from the set list. Up Next's
   * default (non-setlist) mode only occupies index 0, so callers there
   * should pass 1.
   */
  startIndex?: number;
}

// Same text-[11px]/leading-none as ENTRY so label and entries share one text baseline —
// differing sizes here would center-align without ever lining up on a row.
const LABEL = 'shrink-0 text-[11px] leading-none font-bold tracking-[0.12em] text-white/40 uppercase';
const ENTRY = 'text-[11px] leading-none font-medium whitespace-nowrap text-white/50';
const DOT = 'text-[11px] leading-none text-white/25';

/** Slim auto-scrolling ticker of set-list entries beyond what the cards above already show. */
export function QueueStrip({ songs, startIndex = 2 }: QueueStripProps) {
  const queued = songs.slice(startIndex);

  // Rough character-count proxy for content width, so longer queues scroll
  // proportionally slower and stay at a comfortable, constant reading pace
  // rather than a fixed duration racing through long lists.
  const entryText = queued
    .map((s, i) => `#${startIndex + i + 1} ${s.artist} - ${s.title}`)
    .join(' · ');
  const { ref, shouldMarquee } = useMarqueeOverflow(entryText);
  const duration = Math.max(15, entryText.length * 0.15);

  if (queued.length === 0) return null;

  const entries = (
    <div className="inline-flex items-center gap-2.5">
      {queued.map((song, i) => (
        <Fragment key={song.id}>
          {i > 0 && <span className={DOT}>·</span>}
          <span className={ENTRY}>
            {/* +1 converts the slice's own 0-based index back into a real
                filtered-list position; +startIndex accounts for the entries
                (Now Playing / Up Next) already displayed before this strip. */}
            #{startIndex + i + 1} {song.artist} - {song.title}
          </span>
        </Fragment>
      ))}
    </div>
  );

  return (
    <div className="relative box-border flex h-[38px] w-[300px] items-center gap-2.5 overflow-hidden rounded-[10px] border border-white/[0.06] bg-[rgba(15,15,20,0.55)] px-3 backdrop-blur-[8px]">
      {/* Label stays fixed — only the entries below scroll. */}
      <span className={LABEL}>Queue</span>

      <div ref={ref} className="flex h-full w-full items-center overflow-hidden whitespace-nowrap">
        {shouldMarquee ? (
          <motion.div
            className="inline-flex items-center gap-2.5 will-change-transform"
            animate={{ x: ['0%', '-50%'] }}
            transition={{ duration, repeat: Infinity, ease: 'linear' }}
          >
            {entries}
            <span className={DOT}>·</span>
            {entries}
          </motion.div>
        ) : (
          entries
        )}
      </div>
    </div>
  );
}
