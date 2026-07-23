import { AnimatePresence, motion } from 'framer-motion';
import { BlurredArtBackground } from '../components/BlurredArtBackground';
import { useGuestSpotlightStore } from '../hooks/useGuestSpotlightStore';

/** Spotlight/star icon — static SVG, matches the Up Next skip icon treatment. */
function SpotlightIcon() {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="currentColor"
      style={{ width: 14, height: 14, opacity: 0.7 }}
    >
      <path
        fillRule="evenodd"
        d="M10.788 3.21c.448-1.077 1.976-1.077 2.424 0l2.082 5.006 5.404.434c1.164.093 1.636 1.545.749 2.305l-4.117 3.527 1.257 5.273c.271 1.136-.964 2.033-1.96 1.425L12 18.354 7.373 21.18c-.996.608-2.231-.29-1.96-1.425l1.257-5.273-4.117-3.527c-.887-.76-.415-2.212.749-2.305l5.404-.434 2.082-5.005Z"
        clipRule="evenodd"
      />
    </svg>
  );
}

/** Generic silhouette placeholder shown when no avatar URL is provided. */
function AvatarPlaceholder() {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="currentColor"
      style={{ width: 28, height: 28, color: 'rgba(255,255,255,0.25)' }}
    >
      <path
        fillRule="evenodd"
        d="M7.5 6a4.5 4.5 0 1 1 9 0 4.5 4.5 0 0 1-9 0ZM3.751 20.105a8.25 8.25 0 0 1 16.498 0 .75.75 0 0 1-.437.695A18.683 18.683 0 0 1 12 22.5c-2.786 0-5.433-.608-7.812-1.7a.75.75 0 0 1-.437-.695Z"
        clipRule="evenodd"
      />
    </svg>
  );
}

export function GuestSpotlightOverlay() {
  const { guest } = useGuestSpotlightStore();

  const hasAvatar = Boolean(guest.avatarUrl);
  const isPopulated = Boolean(guest.displayName || guest.handle);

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
              key="guest-spotlight-card"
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
                background: hasAvatar
                  ? 'rgba(8,4,18,0.45)'
                  : 'linear-gradient(135deg, rgba(10,6,24,0.72) 0%, rgba(20,12,44,0.62) 100%)',
                backdropFilter: 'blur(20px)',
                WebkitBackdropFilter: 'blur(20px)',
                border: '1px solid rgba(255,255,255,0.08)',
                boxSizing: 'border-box',
                overflow: 'hidden',
              }}
            >
              {/* Blurred avatar background — same treatment as Up Next's album art */}
              <BlurredArtBackground
                artUrl={guest.avatarUrl}
                hasValidArt={hasAvatar}
                dimmed
              />

              {/* Circular avatar thumbnail */}
              <div
                style={{
                  position: 'relative',
                  zIndex: 2,
                  flexShrink: 0,
                  width: 52,
                  height: 52,
                  borderRadius: '50%',
                  overflow: 'hidden',
                  background: 'rgba(255,255,255,0.06)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                {hasAvatar && guest.avatarUrl ? (
                  <img
                    src={guest.avatarUrl}
                    alt=""
                    style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                  />
                ) : (
                  <AvatarPlaceholder />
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
                  overflow: 'hidden',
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
                  <SpotlightIcon />
                  Guest Spotlight
                </div>

                {/* Display name */}
                <div
                  style={{
                    color: 'rgba(255,255,255,0.92)',
                    fontSize: 13,
                    fontWeight: 700,
                    lineHeight: 1.3,
                    fontFamily: 'system-ui, -apple-system, sans-serif',
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                  }}
                >
                  {guest.displayName ?? ''}
                </div>

                {/* @handle */}
                {guest.handle && (
                  <div
                    style={{
                      color: 'rgba(255,255,255,0.60)',
                      fontSize: 11,
                      fontWeight: 500,
                      lineHeight: 1.3,
                      fontFamily: 'system-ui, -apple-system, sans-serif',
                      whiteSpace: 'nowrap',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                    }}
                  >
                    @{guest.handle}
                  </div>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </>
  );
}
