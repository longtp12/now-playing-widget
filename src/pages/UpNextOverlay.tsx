import { AnimatePresence, motion } from "framer-motion";
import { BlurredArtBackground } from "../components/BlurredArtBackground";
import { MarqueeText } from "../components/TrackInfo";
import { useSetlistSongs } from "../hooks/useSetlistSongs";
import { useCueSetlist } from "../hooks/useCueSetlist";
import { getVisibleSongs } from "../lib/setlistIO";
import type { SetlistSong } from "../types/upnext";

/**
 * Up Next overlay always sources from the set list (setlist_songs table).
 *
 *   default mode (?mode absent) → displays songs[0]  (1st in list)
 *   ?mode=setlist               → displays songs[1]  (2nd in list)
 *
 * The distinction exists because in default mode Now Playing reads from
 * Last.fm, so Up Next shows the first queued song. In setlist mode, Now
 * Playing shows songs[0], so Up Next shows songs[1].
 *
 *   ?mode=cue → the next cue after the one the OBS show video is in
 */

/** Skip-forward icon — static SVG, no animation. */
function SkipIcon() {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="currentColor"
      className="size-3.5 opacity-70"
    >
      <path d="M5.055 7.06C3.805 6.347 2.25 7.25 2.25 8.69v8.122c0 1.44 1.555 2.343 2.805 1.628L12 14.471v1.34c0 1.44 1.555 2.343 2.805 1.628l7.108-4.061c1.26-.72 1.26-2.536 0-3.256L14.805 6.08C13.555 5.365 12 6.268 12 7.708v1.34L5.055 7.06Z" />
    </svg>
  );
}

export function UpNextOverlay() {
  const mode = new URLSearchParams(window.location.search).get("mode");
  return mode === "cue" ? <UpNextCueView /> : <UpNextSetlistView />;
}

function UpNextSetlistView() {
  const { songs } = useSetlistSongs();

  const params = new URLSearchParams(window.location.search);
  // ?mode=setlist → Now Playing is showing visibleSongs[0], so Up Next shows visibleSongs[1]
  // IMPORTANT: always index into the filtered list, not the raw songs array, so secret songs
  // are skipped entirely and don't consume an index slot.
  const isSetlistMode = params.get("mode") === "setlist";
  const visibleSongs = getVisibleSongs(songs);
  const song = isSetlistMode
    ? (visibleSongs[1] ?? null)
    : (visibleSongs[0] ?? null);

  return <UpNextCard song={song} />;
}

/** ?mode=cue → the cue after the one the show video is in (song 1 before the show starts). */
function UpNextCueView() {
  const { songs, currentIndex } = useCueSetlist();
  return <UpNextCard song={songs[currentIndex + 1] ?? null} />;
}

function UpNextCard({ song }: { song: SetlistSong | null }) {
  const hasValidArt = Boolean(song?.artUrl);
  const isPopulated = Boolean(song?.title && song?.artist);

  return (
    <>
      <style>{`html, body { background: transparent !important; margin: 0; width: fit-content; height: fit-content; }`}</style>
      <div className="flex min-h-screen items-start justify-start bg-transparent p-0">
        <AnimatePresence>
          {isPopulated && song && (
            <motion.div
              key="up-next-card"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 8 }}
              transition={{ duration: 0.35, ease: "easeInOut" }}
              className={`relative flex w-[300px] flex-row items-center gap-3 overflow-hidden rounded-[14px] border border-white/[0.08] py-2.5 pr-3.5 pl-2.5 backdrop-blur-[20px] ${
                hasValidArt
                  ? "bg-[rgba(8,4,18,0.45)]"
                  : "bg-[linear-gradient(135deg,rgba(10,6,24,0.72)_0%,rgba(20,12,44,0.62)_100%)]"
              }`}
            >
              {/* Blurred art background — dimmed for the overlay */}
              <BlurredArtBackground
                artUrl={song.artUrl}
                hasValidArt={hasValidArt}
                dimmed
              />

              {/* Artwork thumbnail */}
              <div className="relative z-[2] size-[52px] shrink-0 overflow-hidden rounded-lg bg-white/[0.06]">
                {hasValidArt && song.artUrl && (
                  <img
                    src={song.artUrl}
                    alt=""
                    className="block size-full object-cover"
                  />
                )}
              </div>

              {/* Text column */}
              <div className="relative z-[2] flex min-w-0 flex-1 flex-col gap-[3px]">
                {/* Label row */}
                <div className="flex items-center gap-[5px] text-[10px] font-semibold tracking-[0.08em] text-white/55 uppercase">
                  <SkipIcon />
                  Up Next
                </div>

                {/* Title */}
                <MarqueeText
                  text={song.title}
                  className="w-full text-[13px] leading-[1.3] font-bold text-white/[0.92]"
                />

                {/* Artist */}
                <MarqueeText
                  text={song.artist}
                  className="w-full text-[11px] leading-[1.3] font-medium text-white/60"
                />
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </>
  );
}
