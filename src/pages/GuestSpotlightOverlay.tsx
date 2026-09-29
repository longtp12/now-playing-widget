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
      className="size-3.5 opacity-70"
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
      className="size-7 text-white/25"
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
      <style>{`html, body { background: transparent !important; margin: 0; width: fit-content; height: fit-content; }`}</style>
      <div className="inline-flex bg-transparent p-0">
        <AnimatePresence>
          {isPopulated && (
            <motion.div
              key="guest-spotlight-card"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 8 }}
              transition={{ duration: 0.35, ease: 'easeInOut' }}
              className={`relative flex w-[300px] flex-row items-center gap-3 overflow-hidden rounded-[14px] border border-white/[0.08] py-2.5 pr-3.5 pl-2.5 backdrop-blur-[20px] ${
                hasAvatar
                  ? 'bg-[rgba(8,4,18,0.45)]'
                  : 'bg-[linear-gradient(135deg,rgba(10,6,24,0.72)_0%,rgba(20,12,44,0.62)_100%)]'
              }`}
            >
              {/* Blurred avatar background — same treatment as Up Next's album art */}
              <BlurredArtBackground
                artUrl={guest.avatarUrl}
                hasValidArt={hasAvatar}
                dimmed
              />

              {/* Circular avatar thumbnail */}
              <div className="relative z-[2] flex size-[52px] shrink-0 items-center justify-center overflow-hidden rounded-full bg-white/[0.06]">
                {hasAvatar && guest.avatarUrl ? (
                  <img
                    src={guest.avatarUrl}
                    alt=""
                    className="block size-full object-cover"
                  />
                ) : (
                  <AvatarPlaceholder />
                )}
              </div>

              {/* Text column */}
              <div className="relative z-[2] flex min-w-0 flex-1 flex-col gap-[3px] overflow-hidden">
                {/* Label row */}
                <div className="flex items-center gap-[5px] text-[10px] font-semibold tracking-[0.08em] text-white/55 uppercase">
                  <SpotlightIcon />
                  Guest Spotlight
                </div>

                {/* Display name */}
                <div className="truncate text-[13px] leading-[1.3] font-bold text-white/[0.92]">
                  {guest.displayName ?? ''}
                </div>

                {/* @handle */}
                {guest.handle && (
                  <div className="truncate text-[11px] leading-[1.3] font-medium text-white/60">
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
