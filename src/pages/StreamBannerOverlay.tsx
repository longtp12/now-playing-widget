import { AnimatePresence, motion } from 'framer-motion';
import { NoThumbnailCard } from '../components/NoThumbnailCard';
import { MarqueeText } from '../components/TrackInfo';
import { useStreamBannerStore } from '../hooks/useStreamBannerStore';

/**
 * Small circle with a looping opacity/scale pulse — signals "live".
 * Must stay a DIRECT flex item of the row: flex items get their display
 * "blockified", which is what makes width/height apply to this <span> at
 * all (plain inline elements ignore width/height). Wrapping it in another
 * element to adjust position breaks that — use `marginTop` instead.
 */
function PulsingDot({ marginTop = 0 }: { readonly marginTop?: number }) {
  return (
    <motion.span
      animate={{ opacity: [1, 0.4, 1], scale: [1, 0.82, 1] }}
      transition={{ duration: 1.6, repeat: Infinity, ease: 'easeInOut' }}
      style={{
        flexShrink: 0,
        width: 9,
        height: 9,
        marginTop,
        borderRadius: '50%',
        background: '#ef4444',
        boxShadow: '0 0 8px rgba(239,68,68,0.9)',
      }}
    />
  );
}

const textStyleBase = {
  color: 'rgba(255,255,255,0.92)',
  fontSize: 14,
  fontWeight: 700,
  lineHeight: 1.3,
  letterSpacing: '0.02em',
  fontFamily: 'system-ui, -apple-system, sans-serif',
} as const;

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
      <style>{`html, body { background: transparent !important; margin: 0; }`}</style>
      <div
        style={{
          minHeight: '100vh',
          display: 'flex',
          alignItems: 'flex-start',
          justifyContent: 'flex-start',
          padding: 0,
          background: 'transparent',
        }}
      >
        {/* Always renders — a stream is presumably always "live" while this overlay is up */}
        <NoThumbnailCard backgroundUrl={banner.backgroundUrl} width={cardWidth}>
          <div style={{ display: 'flex', alignItems: isManual ? 'flex-start' : 'center', gap: 9, minWidth: 0 }}>
            <PulsingDot marginTop={isManual ? 4 : 0} />
            {/* mode="wait" keeps text in normal flow (no absolute positioning) so an
                'auto'-width card can shrink-to-fit around whichever text is mounted. */}
            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={displayText}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.25, ease: 'easeInOut' }}
                style={{ minWidth: 0, flex: isManual ? 1 : undefined }}
              >
                {isManual ? (
                  // Manual width — wrap text across up to `rows` lines instead of marqueeing.
                  <div
                    style={{
                      ...textStyleBase,
                      display: '-webkit-box',
                      WebkitLineClamp: rows,
                      WebkitBoxOrient: 'vertical',
                      overflow: 'hidden',
                      wordBreak: 'break-word',
                    }}
                  >
                    {displayText}
                  </div>
                ) : (
                  <MarqueeText
                    text={displayText}
                    style={{
                      width: 'auto',
                      // Card caps at 300px; subtract its horizontal padding (32), the dot (9),
                      // and the gap (9) so this has a fixed ceiling instead of an ancestor-derived
                      // one — an ancestor-derived cap here would race with this component's own
                      // ResizeObserver-based overflow measurement (both trying to size off each other).
                      maxWidth: 250,
                      ...textStyleBase,
                    }}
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
