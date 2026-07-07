import { motion, AnimatePresence } from "framer-motion";
import { AlbumArt } from "./AlbumArt";
import { TrackInfo } from "./TrackInfo";
import { PlaybackStatusIndicator } from "./PlaybackStatusIndicator";
import { BlurredArtBackground } from "./BlurredArtBackground";
import { useDominantColor } from "../hooks/useDominantColor";
import type { NowPlayingTrack } from "../hooks/useLastFmNowPlaying";
import type { WidgetStyle } from "../App";

interface NowPlayingWidgetProps {
  track: NowPlayingTrack | null;
  isLoading: boolean;
  error: string | null;
  style?: WidgetStyle;
}

const STATUS_LABELS: Record<string, string> = {
  playing: "Now Playing",
  paused: "Paused",
  offline: "Offline",
};

/**
 * Glassmorphism card that shows the current scrobble / set-list state.
 *
 * Styles (set via ?style= URL param):
 *   default  — full card with glow, all info visible
 *   compact  — smaller disc + card, album line hidden
 *   overlay  — no card chrome (transparent), floats directly on stream canvas
 */
export function NowPlayingWidget({
  track,
  isLoading,
  error,
  style = "default",
}: NowPlayingWidgetProps) {
  const dominantColor = useDominantColor(track?.artworkUrl ?? null);

  const glowRgb = dominantColor ?? [56, 136, 255];
  const glowAlpha = (a: number) =>
    `rgba(${glowRgb[0]}, ${glowRgb[1]}, ${glowRgb[2]}, ${a})`;

  const isCompact = style === "compact";
  const isOverlay = style === "overlay";

  const discSize = isCompact ? 72 : 120;
  const cardPadding = isCompact ? "14px 16px" : "20px 22px";
  const maxWidth = isCompact ? 300 : 380;
  const contentGap = isCompact ? 14 : 20;

  // Overlay: no card background/border/shadow — just floating content
  const cardStyle = isOverlay
    ? {
        position: "relative" as const,
        padding: cardPadding,
        display: "flex",
        alignItems: "center",
        gap: contentGap,
        width: "100%",
        maxWidth,
        boxSizing: "border-box" as const,
      }
    : {
        position: "relative" as const,
        borderRadius: 20,
        padding: cardPadding,
        display: "flex",
        alignItems: "center",
        gap: contentGap,
        width: "100%",
        maxWidth,
        background:
          "linear-gradient(135deg, rgba(12,8,28,0.78) 0%, rgba(25,15,55,0.68) 100%)",
        backdropFilter: "blur(24px)",
        WebkitBackdropFilter: "blur(24px)",
        border: "1px solid transparent",
        boxSizing: "border-box" as const,
        overflow: "hidden" as const,
      };

  return (
    <motion.div
      animate={
        isOverlay
          ? {}
          : {
              boxShadow: `0 0 48px 0 ${glowAlpha(0.3)}, 0 8px 32px rgba(0,0,0,0.5)`,
              borderColor: glowAlpha(0.45),
            }
      }
      transition={{ duration: 1.8, ease: "easeInOut" }}
      style={cardStyle}
    >
      {/* Blurred album-art background — layers 1 & 2 (absolute, behind foreground) */}
      {!isOverlay && (
        <BlurredArtBackground
          artUrl={track?.artworkUrl ?? null}
          hasValidArt={!!track?.artworkUrl}
        />
      )}

      {/* Foreground content at zIndex 2, above the blurred background layers */}
      <div
        style={{ position: "relative", zIndex: 2, width: "100%", minWidth: 0 }}
      >
        <AnimatePresence mode="wait">
          {/* ── Loading skeleton ─────────────────────────────────────────── */}
          {isLoading && (
            <motion.div
              key="loading"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              style={{
                display: "flex",
                alignItems: "center",
                gap: contentGap,
                width: "100%",
              }}
            >
              <div
                style={{
                  width: discSize,
                  height: discSize,
                  borderRadius: "50%",
                  background: "rgba(255,255,255,0.06)",
                  flexShrink: 0,
                  animation: "pulse 1.8s ease-in-out infinite",
                }}
              />
              <div
                style={{
                  flex: 1,
                  display: "flex",
                  flexDirection: "column",
                  gap: 10,
                }}
              >
                <div
                  style={{
                    height: 14,
                    borderRadius: 7,
                    background: "rgba(255,255,255,0.08)",
                    width: "75%",
                    animation: "pulse 1.8s ease-in-out infinite",
                  }}
                />
                <div
                  style={{
                    height: 11,
                    borderRadius: 6,
                    background: "rgba(255,255,255,0.05)",
                    width: "50%",
                    animation: "pulse 1.8s ease-in-out infinite 0.3s",
                  }}
                />
              </div>
            </motion.div>
          )}

          {/* ── Error state ───────────────────────────────────────────────── */}
          {!isLoading && error && (
            <motion.div
              key="error"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              style={{
                display: "flex",
                alignItems: "center",
                gap: contentGap,
                width: "100%",
              }}
            >
              <div
                style={{
                  width: discSize,
                  height: discSize,
                  borderRadius: "50%",
                  background: "linear-gradient(135deg, #3b0a0a, #1e293b)",
                  flexShrink: 0,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <svg
                  width="36"
                  height="36"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="rgba(248,113,113,0.7)"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <circle cx="12" cy="12" r="10" />
                  <line x1="12" y1="8" x2="12" y2="12" />
                  <line x1="12" y1="16" x2="12.01" y2="16" />
                </svg>
              </div>
              <div style={{ flex: 1 }}>
                <p
                  style={{
                    color: "rgba(252,165,165,0.85)",
                    fontSize: "0.8rem",
                    margin: "0 0 4px",
                  }}
                >
                  Can't connect
                </p>
                <p
                  style={{
                    color: "rgba(100,116,139,0.8)",
                    fontSize: "0.7rem",
                    margin: 0,
                  }}
                >
                  {error}
                </p>
              </div>
            </motion.div>
          )}

          {/* ── Empty / offline state ─────────────────────────────────────── */}
          {!isLoading && !error && !track && (
            <motion.div
              key="empty"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              style={{
                display: "flex",
                alignItems: "center",
                gap: contentGap,
                width: "100%",
              }}
            >
              <div
                style={{
                  width: discSize,
                  height: discSize,
                  borderRadius: "50%",
                  background: "linear-gradient(135deg, #1e3a8a, #0f172a)",
                  flexShrink: 0,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <svg
                  width="44"
                  height="44"
                  viewBox="0 0 24 24"
                  fill="rgba(147,197,253,0.4)"
                >
                  <path d="M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z" />
                </svg>
              </div>
              <div>
                <p
                  style={{
                    color: "rgba(255,255,255,0.55)",
                    fontSize: "0.85rem",
                    margin: "0 0 4px",
                    fontWeight: 500,
                  }}
                >
                  Nothing playing
                </p>
                <p
                  style={{
                    color: "rgba(100,116,139,0.7)",
                    fontSize: "0.72rem",
                    margin: 0,
                  }}
                >
                  Waiting for scrobbles…
                </p>
              </div>
            </motion.div>
          )}

          {/* ── Active track ─────────────────────────────────────────────── */}
          {!isLoading && !error && track && (
            <motion.div
              key="track"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              style={{
                display: "flex",
                alignItems: "center",
                gap: contentGap,
                width: "100%",
                minWidth: 0,
              }}
            >
              <div style={{ flexShrink: 0 }}>
                <AlbumArt
                  artworkUrl={track.artworkUrl}
                  isPlaying={track.status === "playing"}
                  trackId={track.trackId}
                  dominantColor={dominantColor}
                  size={discSize}
                />
              </div>

              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: 6,
                  minWidth: 0,
                  flex: 1,
                }}
              >
                <TrackInfo
                  title={track.title}
                  artist={track.artist}
                  album={isCompact ? "" : track.album}
                  trackId={track.trackId}
                />
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <PlaybackStatusIndicator
                    status={track.status}
                    dominantColor={dominantColor}
                  />
                  {!isCompact && (
                    <span
                      style={{
                        fontSize: "0.7rem",
                        color: "rgba(148,163,184,0.65)",
                        letterSpacing: "0.04em",
                        textTransform: "uppercase",
                        marginTop: 4
                      }}
                    >
                      {STATUS_LABELS[track.status]}
                    </span>
                  )}
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </motion.div>
  );
}
