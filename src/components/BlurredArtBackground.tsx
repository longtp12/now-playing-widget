import { AnimatePresence, motion } from 'framer-motion';

interface BlurredArtBackgroundProps {
  readonly artUrl: string | null;
  readonly hasValidArt: boolean;
  /** When true, renders a darker, more desaturated blur — used by the Up Next overlay. */
  readonly dimmed?: boolean;
}

/**
 * Two-layer blurred album-art fill for the NowPlayingWidget card.
 *
 * The parent card must have `position: relative` and `overflow: hidden`
 * so these absolutely-positioned layers are clipped to the card's rounded
 * border, and use `zIndex: 0` / `zIndex: 1` so the card's foreground
 * content (at `zIndex: 2`) always renders on top.
 *
 * Layer 1 — blurred art:
 *   - scale(1.6): scale up to push blurred edges outside the card boundary;
 *     increase to 1.8 if edge artefacts bleed through on very rounded cards.
 *   - blur(24px): heavier = more abstract/moody; reduce to 18px for texture.
 *   - brightness(0.75): keeps art dark enough for white text; range 0.7–0.85.
 *
 * Layer 2 — gradient overlay:
 *   Darkens left/right edges where the thumbnail and text live, ensuring
 *   readable contrast regardless of the art's actual colours.
 *
 * Transitions between tracks use a 500ms opacity crossfade via AnimatePresence.
 * When no valid artwork exists, nothing is rendered and the card falls back to
 * its existing solid/tinted background unchanged.
 */
export function BlurredArtBackground({ artUrl, hasValidArt, dimmed = false }: BlurredArtBackgroundProps) {
  if (!hasValidArt || !artUrl) return null;

  return (
    <>
      {/* Layer 1 — heavily blurred, scaled-up album art */}
      <AnimatePresence>
        <motion.div
          key={artUrl}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.5, ease: 'easeInOut' }}
          style={{
            position: 'absolute',
            inset: 0,
            zIndex: 0,
            backgroundImage: `url(${artUrl})`,
            backgroundSize: 'cover',
            backgroundPosition: 'center',
            // Scale up to keep blurred edges outside the overflow-hidden boundary
            transform: 'scale(1.3)', // tune: 1.5–1.8
            filter: dimmed
              // ? 'blur(18px) brightness(0.6)'
              ? 'blur(10px) brightness(0.75)'
              : 'blur(10px) brightness(0.75)', // tune: blur 20–28px, brightness 0.7–0.85
            willChange: 'transform',
          }}
        />
      </AnimatePresence>

      {/* Layer 2 — gradient overlay for text contrast at card edges */}
      <div
        style={{
          position: 'absolute',
          inset: 0,
          zIndex: 1,
          background:
            'linear-gradient(90deg, rgba(0,0,0,0.50) 0%, rgba(0,0,0,0.30) 45%, rgba(0,0,0,0.50) 100%)',
          pointerEvents: 'none',
        }}
      />
    </>
  );
}
