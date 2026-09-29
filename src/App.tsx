import { Routes, Route } from "react-router-dom";
import "./App.css";
import { RequireAuth } from "./components/RequireAuth";
import { NowPlayingWidget } from "./components/NowPlayingWidget";
import { useLastFmNowPlaying } from "./hooks/useLastFmNowPlaying";
import { useSetlistSongs } from "./hooks/useSetlistSongs";
import { getVisibleSongs } from "./lib/setlistIO";
import { UpNextOverlay } from "./pages/UpNextOverlay";
import { UpNextControl } from "./pages/UpNextControl";
import { QueueStripOverlay } from "./pages/QueueStripOverlay";
import { GuestSpotlightOverlay } from "./pages/GuestSpotlightOverlay";
import { GuestSpotlightControl } from "./pages/GuestSpotlightControl";
import { CountdownOverlay } from "./pages/CountdownOverlay";
import { CountdownControl } from "./pages/CountdownControl";
import { StreamBannerOverlay } from "./pages/StreamBannerOverlay";
import { StreamBannerControl } from "./pages/StreamBannerControl";
import type { NowPlayingTrack } from "./hooks/useLastFmNowPlaying";

/** Visual-variant param: ?style=default|compact|overlay */
export type WidgetStyle = "default" | "compact" | "overlay";

// ── Now Playing: Last.fm mode (default) ─────────────────────────────────────
function NowPlayingDefaultView({ widgetStyle }: { widgetStyle: WidgetStyle }) {
  const { track, isLoading, error } = useLastFmNowPlaying();
  const pageStyle = {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    padding: widgetStyle === "overlay" ? "0" : "24px",
    background: "transparent",
  };
  return (
    <div style={pageStyle}>
      <NowPlayingWidget
        track={track}
        isLoading={isLoading}
        error={error}
        style={widgetStyle}
      />
    </div>
  );
}

// ── Now Playing: Set-list mode (?mode=setlist) ────────────────────────────────
// Last.fm polling is NOT started — this component only subscribes to setlist_songs.
function NowPlayingSetlistView({ widgetStyle }: { widgetStyle: WidgetStyle }) {
  const { songs } = useSetlistSongs();
  // Filter out secret songs before indexing so hidden songs don't shift what's displayed
  const visibleSongs = getVisibleSongs(songs);
  const song = visibleSongs[0] ?? null;

  // Map SetlistSong → NowPlayingTrack so NowPlayingWidget stays unchanged
  const track: NowPlayingTrack | null = song
    ? {
        trackId: song.id,
        artist: song.artist,
        title: song.title,
        album: song.album,
        artworkUrl: song.artUrl,
        status: "playing",
      }
    : null;

  const pageStyle = {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    padding: widgetStyle === "overlay" ? "0" : "24px",
    background: "transparent",
  };
  return (
    <div style={pageStyle}>
      <NowPlayingWidget
        track={track}
        isLoading={false}
        error={null}
        style={widgetStyle}
      />
    </div>
  );
}

function NowPlayingPage() {
  const params = new URLSearchParams(window.location.search);
  // ?style=  → visual variant (default | compact | overlay)
  const widgetStyle = (params.get("style") ?? "default") as WidgetStyle;
  // ?mode=setlist → source from set list instead of Last.fm
  const mode = params.get("mode") ?? "";

  return (
    <>
      <style>{`html, body { background: transparent !important; }`}</style>
      {mode === "setlist" ? (
        <NowPlayingSetlistView widgetStyle={widgetStyle} />
      ) : (
        <NowPlayingDefaultView widgetStyle={widgetStyle} />
      )}
    </>
  );
}

function App() {
  return (
    <Routes>
      <Route path="/" element={<NowPlayingPage />} />
      <Route path="/up-next" element={<UpNextOverlay />} />
      <Route
        path="/up-next/control"
        element={
          <RequireAuth>
            <UpNextControl />
          </RequireAuth>
        }
      />
      <Route path="/queue-strip" element={<QueueStripOverlay />} />
      <Route path="/guest-spotlight" element={<GuestSpotlightOverlay />} />
      <Route
        path="/guest-spotlight/control"
        element={
          <RequireAuth>
            <GuestSpotlightControl />
          </RequireAuth>
        }
      />
      <Route path="/countdown" element={<CountdownOverlay />} />
      <Route
        path="/countdown/control"
        element={
          <RequireAuth>
            <CountdownControl />
          </RequireAuth>
        }
      />
      <Route path="/stream-banner" element={<StreamBannerOverlay />} />
      <Route
        path="/stream-banner/control"
        element={
          <RequireAuth>
            <StreamBannerControl />
          </RequireAuth>
        }
      />
    </Routes>
  );
}

export default App;
