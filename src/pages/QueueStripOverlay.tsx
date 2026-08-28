import { QueueStrip } from "../components/QueueStrip";
import { useSetlistSongs } from "../hooks/useSetlistSongs";
import { getVisibleSongs } from "../lib/setlistIO";

/**
 * Standalone overlay for the queue strip — a separate OBS Browser Source
 * from Now Playing / Up Next, positioned manually beneath them in-scene.
 *
 *   default mode (?mode absent) → only Up Next (index 0) is shown elsewhere,
 *                                  so the queue starts at index 1
 *   ?mode=setlist               → Now Playing (index 0) + Up Next (index 1)
 *                                  are both shown elsewhere, so the queue
 *                                  starts at index 2
 */
export function QueueStripOverlay() {
  const { songs } = useSetlistSongs();

  const params = new URLSearchParams(window.location.search);
  const isSetlistMode = params.get("mode") === "setlist";
  const visibleSongs = getVisibleSongs(songs);

  return (
    <>
      <style>{`html, body { background: transparent !important; margin: 0; width: fit-content; height: fit-content; }`}</style>
      <div
        style={{
          minHeight: "100vh",
          display: "flex",
          alignItems: "flex-start",
          justifyContent: "flex-start",
          padding: 0,
          background: "transparent",
        }}
      >
        <QueueStrip songs={visibleSongs} startIndex={isSetlistMode ? 2 : 1} />
      </div>
    </>
  );
}
