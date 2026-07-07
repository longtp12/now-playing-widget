import { AnimatePresence, motion } from 'framer-motion';
import { BlurredArtBackground } from '../components/BlurredArtBackground';
import { useUpNextStore } from '../hooks/useUpNextStore';

/** Skip-forward icon — static SVG, no animation. */
function SkipIcon() {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="currentColor"
      style={{ width: 14, height: 14, opacity: 0.7 }}
    >
      <path d="M5.055 7.06C3.805 6.347 2.25 7.25 2.25 8.69v8.122c0 1.44 1.555 2.343 2.805 1.628L12 14.471v1.34c0 1.44 1.555 2.343 2.805 1.628l7.108-4.061c1.26-.72 1.26-2.536 0-3.256L14.805 6.08C13.555 5.365 12 6.268 12 7.708v1.34L5.055 7.06Z" />
    </svg>
  );
}

export function UpNextOverlay() {
  const { upNext } = useUpNextStore();

  const hasValidArt = Boolean(upNext.artUrl);
  const isPopulated = Boolean(upNext.title && upNext.artist);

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
        <AnimatePresence>
          {isPopulated && (
            <motion.div
              key="up-next-card"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 8 }}
              transition={{ duration: 0.35, ease: 'easeInOut' }}
              style={{
                position: 'relative',
                borderRadius: 14,
                padding: '10px 14px 10px 10px',
                display: 'flex',
                flexDirection: 'row',
                alignItems: 'center',
                gap: 12,
                width: 300,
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
              {/* Blurred art background — dimmed for the overlay */}
              <BlurredArtBackground
                artUrl={upNext.artUrl}
                hasValidArt={hasValidArt}
                dimmed
              />

              {/* Artwork thumbnail */}
              <div
                style={{
                  position: 'relative',
                  zIndex: 2,
                  flexShrink: 0,
                  width: 52,
                  height: 52,
                  borderRadius: 8,
                  overflow: 'hidden',
                  background: 'rgba(255,255,255,0.06)',
                }}
              >
                {hasValidArt && upNext.artUrl && (
                  <img
                    src={upNext.artUrl}
                    alt=""
                    style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                  />
                )}
              </div>

              {/* Text column */}
              <div
                style={{
                  position: 'relative',
                  zIndex: 2,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 3,
                  minWidth: 0,
                  flex: 1,
                }}
              >
                {/* Label row */}
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 5,
                    color: 'rgba(255,255,255,0.55)',
                    fontSize: 10,
                    fontWeight: 600,
                    letterSpacing: '0.08em',
                    textTransform: 'uppercase',
                    fontFamily: 'system-ui, -apple-system, sans-serif',
                  }}
                >
                  <SkipIcon />
                  Up Next
                </div>

                {/* Title */}
                <div
                  style={{
                    color: 'rgba(255,255,255,0.92)',
                    fontSize: 13,
                    fontWeight: 700,
                    lineHeight: 1.3,
                    fontFamily: 'system-ui, -apple-system, sans-serif',
                    overflow: 'hidden',
                    whiteSpace: 'nowrap',
                    textOverflow: 'ellipsis',
                  }}
                >
                  {upNext.title}
                </div>

                {/* Artist */}
                <div
                  style={{
                    color: 'rgba(255,255,255,0.60)',
                    fontSize: 11,
                    fontWeight: 500,
                    lineHeight: 1.3,
                    fontFamily: 'system-ui, -apple-system, sans-serif',
                    overflow: 'hidden',
                    whiteSpace: 'nowrap',
                    textOverflow: 'ellipsis',
                  }}
                >
                  {upNext.artist}
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </>
  );
}
