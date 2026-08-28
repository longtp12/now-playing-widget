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

const labelStyle: React.CSSProperties = {
  color: 'rgba(255,255,255,0.4)',
  // Same fontSize/lineHeight as entryStyle so both share one text baseline —
  // differing sizes here would center-align without ever lining up on a row.
  fontSize: 11,
  fontWeight: 700,
  lineHeight: 1,
  letterSpacing: '0.12em',
  textTransform: 'uppercase',
  fontFamily: 'system-ui, -apple-system, sans-serif',
  flexShrink: 0,
};

const entryStyle: React.CSSProperties = {
  color: 'rgba(255,255,255,0.5)',
  fontSize: 11,
  fontWeight: 500,
  lineHeight: 1,
  fontFamily: 'system-ui, -apple-system, sans-serif',
  whiteSpace: 'nowrap',
};

const dotStyle: React.CSSProperties = {
  color: 'rgba(255,255,255,0.25)',
  fontSize: 11,
  lineHeight: 1,
};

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
    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>
      {queued.map((song, i) => (
        <Fragment key={song.id}>
          {i > 0 && <span style={dotStyle}>·</span>}
          <span style={entryStyle}>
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
    <div
      style={{
        position: 'relative',
        width: 300,
        height: 38,
        borderRadius: 10,
        background: 'rgba(15,15,20,0.55)',
        backdropFilter: 'blur(8px)',
        WebkitBackdropFilter: 'blur(8px)',
        border: '1px solid rgba(255,255,255,0.06)',
        boxSizing: 'border-box',
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        padding: '0 12px',
        overflow: 'hidden',
      }}
    >
      {/* Label stays fixed — only the entries below scroll. */}
      <span style={labelStyle}>Queue</span>

      <div
        ref={ref}
        style={{
          overflow: 'hidden',
          whiteSpace: 'nowrap',
          width: '100%',
          height: '100%',
          display: 'flex',
          alignItems: 'center',
        }}
      >
        {shouldMarquee ? (
          <motion.div
            style={{ display: 'inline-flex', alignItems: 'center', gap: 10, willChange: 'transform' }}
            animate={{ x: ['0%', '-50%'] }}
            transition={{ duration, repeat: Infinity, ease: 'linear' }}
          >
            {entries}
            <span style={dotStyle}>·</span>
            {entries}
          </motion.div>
        ) : (
          entries
        )}
      </div>
    </div>
  );
}
