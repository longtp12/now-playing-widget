import type { ReactNode } from "react";
import { QueueStrip } from "../components/QueueStrip";
import { useSetlistSongs } from "../hooks/useSetlistSongs";
import { useCueSetlist } from "../hooks/useCueSetlist";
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
 *   ?mode=cue                   → the cues after the current one and Up Next
 */
export function QueueStripOverlay() {
  const mode = new URLSearchParams(window.location.search).get("mode");
  return mode === "cue" ? <QueueStripCueView /> : <QueueStripSetlistView />;
}

function QueueStripSetlistView() {
  const { songs } = useSetlistSongs();

  const params = new URLSearchParams(window.location.search);
  const isSetlistMode = params.get("mode") === "setlist";
  const visibleSongs = getVisibleSongs(songs);

  return (
    <QueueStripPage>
      <QueueStrip songs={visibleSongs} startIndex={isSetlistMode ? 2 : 1} />
    </QueueStripPage>
  );
}

function QueueStripCueView() {
  const { songs, currentIndex } = useCueSetlist();
  // currentIndex is -1 before the first cue, so this starts at song 2 (song 1 is Up Next).
  return (
    <QueueStripPage>
      <QueueStrip songs={songs} startIndex={currentIndex + 2} />
    </QueueStripPage>
  );
}

function QueueStripPage({ children }: { children: ReactNode }) {
  return (
    <>
      <style>{`html, body { background: transparent !important; margin: 0; width: fit-content; height: fit-content; }`}</style>
      <div className="flex min-h-screen items-start justify-start bg-transparent p-0">{children}</div>
    </>
  );
}
