import { Routes, Route } from "react-router-dom";
import "./App.css";
import { RequireAuth } from "./components/RequireAuth";
import { NowPlayingWidget } from "./components/NowPlayingWidget";
import { useLastFmNowPlaying } from "./hooks/useLastFmNowPlaying";
import { useExtensionNowPlaying } from "./hooks/useExtensionNowPlaying";
import { useSetlistSongs } from "./hooks/useSetlistSongs";
import { useCueSetlist } from "./hooks/useCueSetlist";
import { getVisibleSongs } from "./lib/setlistIO";
import { UpNextOverlay } from "./pages/UpNextOverlay";
import { UpNextControl } from "./pages/UpNextControl";
import { QueueStripOverlay } from "./pages/QueueStripOverlay";
import { GuestSpotlightOverlay } from "./pages/GuestSpotlightOverlay";
import { NowPlayingControl } from "./pages/NowPlayingControl";
import { GuestSpotlightControl } from "./pages/GuestSpotlightControl";
import { CountdownOverlay } from "./pages/CountdownOverlay";
import { CountdownControl } from "./pages/CountdownControl";
import { StreamBannerOverlay } from "./pages/StreamBannerOverlay";
import { StreamBannerControl } from "./pages/StreamBannerControl";
import { CueControl } from "./pages/CueControl";
import { CueStage } from "./pages/CueStage";
import { CueSubtitlesOverlay } from "./pages/CueSubtitlesOverlay";
import { AmperoTones } from "./pages/AmperoTones";
import type { NowPlayingTrack } from "./hooks/useLastFmNowPlaying";

/** Visual-variant param: ?style=default|compact|overlay|neon */
export type WidgetStyle = "default" | "compact" | "overlay" | "neon";

/** Page padding per style; neon needs more so its glow isn't cut off at the source's edge. */
const PAGE_PADDING: Record<WidgetStyle, string> = {
  default: "p-6",
  compact: "p-6",
  overlay: "p-0",
  neon: "p-12",
};

function pageClass(widgetStyle: WidgetStyle) {
  return `flex items-center justify-center bg-transparent ${PAGE_PADDING[widgetStyle] ?? PAGE_PADDING.default}`;
}

// ── Now Playing: Last.fm mode (default) ─────────────────────────────────────
function NowPlayingDefaultView({ widgetStyle }: { widgetStyle: WidgetStyle }) {
  const { track, isLoading, error } = useLastFmNowPlaying();
  return (
    <div className={pageClass(widgetStyle)}>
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

  return (
    <div className={pageClass(widgetStyle)}>
      <NowPlayingWidget
        track={track}
        isLoading={false}
        error={null}
        style={widgetStyle}
      />
    </div>
  );
}

// ── Now Playing: browser-extension mode (?mode=extension) ─────────────────────
// Last.fm polling is NOT started — the extension in extension/ pushes what is playing
// in YouTube / YouTube Music (including position and duration) to Supabase.
function NowPlayingExtensionView({ widgetStyle }: { widgetStyle: WidgetStyle }) {
  const { track, isLoading, error } = useExtensionNowPlaying();
  return (
    <div className={pageClass(widgetStyle)}>
      <NowPlayingWidget
        track={track}
        isLoading={isLoading}
        error={error}
        style={widgetStyle}
        emptyHint="Waiting for the extension…"
      />
    </div>
  );
}

// ── Now Playing: cue mode (?mode=cue) ─────────────────────────────────────────
// Follows the OBS show video through the cue sheet stored in OBS; no Supabase.
function NowPlayingCueView({ widgetStyle }: { widgetStyle: WidgetStyle }) {
  const { track, isLoading, error, emptyHint, inBlank } = useCueSetlist();
  // In a blank cue (MC talk, intermission) the whole card fades out until the next song.
  return (
    <div
      className={`${pageClass(widgetStyle)} transition-opacity duration-700 ${inBlank ? "opacity-0" : "opacity-100"}`}
    >
      <NowPlayingWidget
        track={track}
        isLoading={isLoading}
        error={error}
        style={widgetStyle}
        emptyHint={emptyHint}
        showAlbum={false}
      />
    </div>
  );
}

function NowPlayingPage() {
  const params = new URLSearchParams(window.location.search);
  // ?style=  → visual variant (default | compact | overlay | neon)
  const widgetStyle = (params.get("style") ?? "default") as WidgetStyle;
  // ?mode=setlist → source from set list instead of Last.fm
  // ?mode=extension → source from the browser extension (YouTube / YouTube Music)
  // ?mode=cue → follow the OBS show video through a cue sheet
  const mode = params.get("mode") ?? "";

  return (
    <>
      <style>{`html, body { background: transparent !important; }`}</style>
      {mode === "setlist" ? (
        <NowPlayingSetlistView widgetStyle={widgetStyle} />
      ) : mode === "cue" ? (
        <NowPlayingCueView widgetStyle={widgetStyle} />
      ) : mode === "extension" ? (
        <NowPlayingExtensionView widgetStyle={widgetStyle} />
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
      <Route
        path="/now-playing/control"
        element={
          <RequireAuth>
            <NowPlayingControl />
          </RequireAuth>
        }
      />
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
      {/* No RequireAuth: the cue panel only talks to the visitor's own local OBS. */}
      <Route path="/cue/control" element={<CueControl />} />
      <Route path="/cue/stage" element={<CueStage />} />
      <Route path="/cue/subtitles" element={<CueSubtitlesOverlay />} />
      <Route
        path="/ampero"
        element={
          <RequireAuth>
            <AmperoTones />
          </RequireAuth>
        }
      />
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
