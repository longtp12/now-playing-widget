import type { CSSProperties } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { NoThumbnailCard } from '../components/NoThumbnailCard';
import { MarqueeText } from '../components/TrackInfo';
import { useStreamBannerStore } from '../hooks/useStreamBannerStore';

/**
 * Small circle with a looping opacity/scale pulse — signals "live".
 * Must stay a DIRECT flex item of the row: flex items get their display
 * "blockified", which is what makes width/height apply to this <span> at
 * all (plain inline elements ignore width/height). Wrapping it in another
 * element to adjust position breaks that — pass a margin class via `className` instead.
 */
function PulsingDot({ className = '' }: { readonly className?: string }) {
  return (
    <motion.span
      animate={{ opacity: [1, 0.4, 1], scale: [1, 0.82, 1] }}
      transition={{ duration: 1.6, repeat: Infinity, ease: 'easeInOut' }}
      className={`size-[9px] shrink-0 rounded-full bg-[#ef4444] shadow-[0_0_8px_rgba(239,68,68,0.9)] ${className}`}
    />
  );
}

const TEXT = 'text-sm leading-[1.3] font-bold tracking-[0.02em] text-white/[0.92]';

export function StreamBannerOverlay() {
  const { banner } = useStreamBannerStore();

  const displayText = banner.streamName?.trim() ? banner.streamName : 'LIVE';
  const widthMode = banner.widthMode ?? 'auto';
  const isManual = widthMode === 'manual';
  const rows = Math.max(1, banner.manualRows ?? 2);

  const cardWidth: number | 'fit-content' =
    widthMode === 'auto' ? 'fit-content' : widthMode === 'manual' ? (banner.manualWidth ?? 300) : 300;

  return (
    <>
      <style>{`html, body { background: transparent !important; margin: 0; width: fit-content; height: fit-content; }`}</style>
      <div className="inline-flex bg-transparent p-0">
        {/* Always renders — a stream is presumably always "live" while this overlay is up */}
        <NoThumbnailCard backgroundUrl={banner.backgroundUrl} width={cardWidth}>
          <div className={`flex min-w-0 gap-[9px] ${isManual ? 'items-start' : 'items-center'}`}>
            <PulsingDot className={isManual ? 'mt-1' : ''} />
            {/* mode="wait" keeps text in normal flow (no absolute positioning) so an
                'auto'-width card can shrink-to-fit around whichever text is mounted. */}
            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={displayText}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.25, ease: 'easeInOut' }}
                className={`min-w-0 ${isManual ? 'flex-1' : ''}`}
              >
                {isManual ? (
                  // Manual width — wrap text across up to `rows` lines instead of marqueeing.
                  <div
                    style={{ '--rows': rows } as CSSProperties}
                    className={`${TEXT} line-clamp-(--rows) [word-break:break-word]`}
                  >
                    {displayText}
                  </div>
                ) : (
                  <MarqueeText
                    text={displayText}
                    // Card caps at 300px; subtract its horizontal padding (32), the dot (9),
                    // and the gap (9) so this has a fixed ceiling instead of an ancestor-derived
                    // one — an ancestor-derived cap here would race with this component's own
                    // ResizeObserver-based overflow measurement (both trying to size off each other).
                    className={`${TEXT} w-auto max-w-[250px]`}
                  />
                )}
              </motion.div>
            </AnimatePresence>
          </div>
        </NoThumbnailCard>
      </div>
    </>
  );
}
