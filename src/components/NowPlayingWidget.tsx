import { motion, AnimatePresence } from "framer-motion";
import { AlbumArt } from "./AlbumArt";
import { TrackInfo } from "./TrackInfo";
import { PlaybackStatusIndicator } from "./PlaybackStatusIndicator";
import { BlurredArtBackground } from "./BlurredArtBackground";
import { NeonNowPlayingCard } from "./NeonNowPlayingCard";
import { NowPlayingProgress } from "./NowPlayingProgress";
import { useDominantColor } from "../hooks/useDominantColor";
import type { NowPlayingTrack } from "../hooks/useLastFmNowPlaying";
import type { WidgetStyle } from "../App";

interface NowPlayingWidgetProps {
  track: NowPlayingTrack | null;
  isLoading: boolean;
  error: string | null;
  style?: WidgetStyle;
  /** Second line of the empty state; names whatever source is being waited on. */
  emptyHint?: string;
  /** Hide the album line — cue mode's "album" is just the show title, repeated for every song. */
  showAlbum?: boolean;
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
 *   neon     — black card with a pulsing neon tube as its border (NeonNowPlayingCard)
 */
export function NowPlayingWidget({
  track,
  isLoading,
  error,
  style = "default",
  emptyHint = "Waiting for scrobbles…",
  showAlbum = true,
}: NowPlayingWidgetProps) {
  const dominantColor = useDominantColor(track?.artworkUrl ?? null);

  if (style === "neon") {
    return (
      <NeonNowPlayingCard
        track={track}
        isLoading={isLoading}
        error={error}
        emptyHint={emptyHint}
        showAlbum={showAlbum}
        dominantColor={dominantColor}
      />
    );
  }

  const glowRgb = dominantColor ?? [56, 136, 255];
  const glowAlpha = (a: number) =>
    `rgba(${glowRgb[0]}, ${glowRgb[1]}, ${glowRgb[2]}, ${a})`;

  const isCompact = style === "compact";
  const isOverlay = style === "overlay";

  const discSize = isCompact ? 72 : 120;
  const discClass = isCompact ? "size-[72px]" : "size-[120px]";
  const rowGap = isCompact ? "gap-3.5" : "gap-5";
  const cardPadding = isCompact ? "px-4 py-3.5" : "px-[22px] py-5";
  const cardMaxWidth = isCompact ? "max-w-[300px]" : "max-w-[380px]";

  // Overlay: no card background/border/shadow — just floating content
  const cardClass = `relative flex w-full items-center ${rowGap} ${cardPadding} ${cardMaxWidth} ${
    isOverlay
      ? ""
      : "overflow-hidden rounded-[20px] border border-transparent bg-[linear-gradient(135deg,rgba(12,8,28,0.78)_0%,rgba(25,15,55,0.68)_100%)] backdrop-blur-[24px]"
  }`;

  const stateRow = `flex w-full items-center ${rowGap}`;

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
      className={cardClass}
    >
      {/* Blurred album-art background — layers 1 & 2 (absolute, behind foreground) */}
      {!isOverlay && (
        <BlurredArtBackground
          artUrl={track?.artworkUrl ?? null}
          hasValidArt={!!track?.artworkUrl}
        />
      )}

      {/* Foreground content at z-[2], above the blurred background layers */}
      <div className="relative z-[2] w-full min-w-0">
        <AnimatePresence mode="wait">
          {/* ── Loading skeleton ─────────────────────────────────────────── */}
          {isLoading && (
            <motion.div
              key="loading"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className={stateRow}
            >
              <div
                className={`${discClass} shrink-0 animate-pulse rounded-full bg-white/[0.06]`}
              />
              <div className="flex flex-1 flex-col gap-2.5">
                <div className="h-3.5 w-3/4 animate-pulse rounded-[7px] bg-white/[0.08]" />
                <div className="h-[11px] w-1/2 animate-pulse rounded-md bg-white/5 [animation-delay:0.3s]" />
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
              className={stateRow}
            >
              <div
                className={`${discClass} flex shrink-0 items-center justify-center rounded-full bg-[linear-gradient(135deg,#3b0a0a,#1e293b)]`}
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
              <div className="flex-1">
                <p className="mb-1 text-[0.8rem] text-[rgba(252,165,165,0.85)]">
                  Can't connect
                </p>
                <p className="text-[0.7rem] text-[rgba(100,116,139,0.8)]">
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
              className={stateRow}
            >
              <div
                className={`${discClass} flex shrink-0 items-center justify-center rounded-full bg-[linear-gradient(135deg,#1e3a8a,#0f172a)]`}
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
                <p className="mb-1 text-[0.85rem] font-medium text-white/55">
                  Nothing playing
                </p>
                <p className="text-[0.72rem] text-[rgba(100,116,139,0.7)]">
                  {emptyHint}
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
              className={`${stateRow} min-w-0`}
            >
              <div className="shrink-0">
                <AlbumArt
                  artworkUrl={track.artworkUrl}
                  isPlaying={track.status === "playing"}
                  trackId={track.trackId}
                  dominantColor={dominantColor}
                  size={discSize}
                />
              </div>

              <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                <TrackInfo
                  title={track.title}
                  artist={track.artist}
                  album={isCompact || !showAlbum ? "" : track.album}
                  trackId={track.trackId}
                />
                <div className="flex items-center gap-2">
                  <PlaybackStatusIndicator
                    status={track.status}
                    dominantColor={dominantColor}
                  />
                  {!isCompact && (
                    <span className="mt-1 text-[0.7rem] tracking-[0.04em] text-[rgba(148,163,184,0.65)] uppercase">
                      {STATUS_LABELS[track.status]}
                    </span>
                  )}
                </div>
                {track.durationMs ? (
                  <NowPlayingProgress
                    track={track}
                    durationMs={track.durationMs}
                    dominantColor={dominantColor}
                    showTime={!isCompact}
                  />
                ) : null}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </motion.div>
  );
}
