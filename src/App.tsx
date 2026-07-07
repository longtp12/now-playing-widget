import { Routes, Route } from 'react-router-dom';
import './App.css';
import { NowPlayingWidget } from './components/NowPlayingWidget';
import { useLastFmNowPlaying } from './hooks/useLastFmNowPlaying';
import { UpNextOverlay } from './pages/UpNextOverlay';
import { UpNextControl } from './pages/UpNextControl';

export type WidgetMode = 'default' | 'compact' | 'overlay';

function NowPlayingPage() {
  const { track, isLoading, error } = useLastFmNowPlaying();

  const params = new URLSearchParams(window.location.search);
  const mode = (params.get('mode') ?? 'default') as WidgetMode;

  // All modes use a transparent page — the card provides its own background
  const pageStyle = {
    minHeight: '100vh',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: mode === 'overlay' ? '0' : '24px',
    background: 'transparent',
  };

  return (
    <>
      <style>{`html, body { background: transparent !important; }`}</style>
      <div style={pageStyle}>
        <NowPlayingWidget track={track} isLoading={isLoading} error={error} mode={mode} />
      </div>
    </>
  );
}

function App() {
  return (
    <Routes>
      <Route path="/" element={<NowPlayingPage />} />
      <Route path="/up-next" element={<UpNextOverlay />} />
      <Route path="/up-next/control" element={<UpNextControl />} />
    </Routes>
  );
}

export default App;

