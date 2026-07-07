import { useState } from 'react';
import { useUpNextStore } from '../hooks/useUpNextStore';
import { useTrackSearch } from '../hooks/useTrackSearch';
import type { ItunesTrack } from '../types/upnext';

/** Replace 100x100 thumbnail with 600x600 for higher-res artwork. */
function upgradeArtUrl(url: string): string {
  return url.replace('100x100', '600x600');
}

function ConnectionDot({ status }: { readonly status: 'connecting' | 'subscribed' | 'error' }) {
  let color = '#ef4444';
  if (status === 'subscribed') color = '#22c55e';
  else if (status === 'connecting') color = '#eab308';

  let label = 'Error';
  if (status === 'subscribed') label = 'Connected';
  else if (status === 'connecting') label = 'Connecting…';
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12, color: '#aaa' }}>
      <span
        style={{
          display: 'inline-block',
          width: 8,
          height: 8,
          borderRadius: '50%',
          background: color,
          boxShadow: `0 0 6px ${color}`,
        }}
      />
      {label}
    </span>
  );
}

export function UpNextControl() {
  const [query, setQuery] = useState('');
  const { upNext, connectionStatus, setUpNext, clearUpNext } = useUpNextStore();
  const { results, isLoading, error } = useTrackSearch(query);

  const handleSelect = (track: ItunesTrack) => {
    setUpNext({
      title: track.trackName,
      artist: track.artistName,
      artUrl: upgradeArtUrl(track.artworkUrl100),
    });
    setQuery('');
  };

  const hasCurrentTrack = Boolean(upNext.title || upNext.artist);

  return (
    <div
      style={{
        minHeight: '100vh',
        background: '#111',
        color: '#fff',
        fontFamily: 'system-ui, -apple-system, sans-serif',
        padding: '32px 24px',
        boxSizing: 'border-box',
      }}
    >
      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 24 }}>
        <h1 style={{ margin: 0, fontSize: 20, fontWeight: 700 }}>Up Next — Control Panel</h1>
        <ConnectionDot status={connectionStatus} />
      </div>

      {/* Current state */}
      {hasCurrentTrack && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 12,
            background: '#1e1e1e',
            borderRadius: 10,
            padding: '12px 14px',
            marginBottom: 20,
          }}
        >
          {upNext.artUrl && (
            <img
              src={upNext.artUrl}
              alt=""
              style={{ width: 44, height: 44, borderRadius: 6, objectFit: 'cover', flexShrink: 0 }}
            />
          )}
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 13, fontWeight: 600, color: '#fff', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {upNext.title}
            </div>
            <div style={{ fontSize: 12, color: '#888', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {upNext.artist}
            </div>
          </div>
          <button
            onClick={clearUpNext}
            style={{
              background: 'rgba(255,255,255,0.08)',
              border: '1px solid rgba(255,255,255,0.12)',
              borderRadius: 6,
              color: '#ccc',
              fontSize: 12,
              padding: '6px 12px',
              cursor: 'pointer',
              flexShrink: 0,
            }}
          >
            Clear
          </button>
        </div>
      )}

      {/* Search input */}
      <div style={{ position: 'relative', marginBottom: 6 }}>
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search for a track…"
          style={{
            width: '100%',
            background: '#1e1e1e',
            border: '1px solid #333',
            borderRadius: 8,
            color: '#fff',
            fontSize: 14,
            padding: '10px 12px',
            boxSizing: 'border-box',
            outline: 'none',
          }}
        />
        {isLoading && (
          <span
            style={{
              position: 'absolute',
              right: 12,
              top: '50%',
              transform: 'translateY(-50%)',
              fontSize: 12,
              color: '#666',
            }}
          >
            Searching…
          </span>
        )}
      </div>

      {/* Inline error */}
      {error && (
        <div style={{ fontSize: 12, color: '#ef4444', marginBottom: 8 }}>{error}</div>
      )}

      {/* Results list */}
      {results.length > 0 && (
        <ul
          style={{
            listStyle: 'none',
            margin: 0,
            padding: 0,
            background: '#1a1a1a',
            borderRadius: 10,
            border: '1px solid #2a2a2a',
            overflow: 'hidden',
          }}
        >
          {results.map((track) => (
            <li key={track.trackId}>
              <button
                onClick={() => handleSelect(track)}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 12,
                  width: '100%',
                  background: 'transparent',
                  border: 'none',
                  borderBottom: '1px solid #222',
                  padding: '10px 12px',
                  cursor: 'pointer',
                  textAlign: 'left',
                  color: '#fff',
                }}
                onMouseEnter={(e) => (e.currentTarget.style.background = '#252525')}
                onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
              >
                <img
                  src={track.artworkUrl100}
                  alt=""
                  style={{ width: 40, height: 40, borderRadius: 5, objectFit: 'cover', flexShrink: 0 }}
                />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div
                    style={{
                      fontSize: 13,
                      fontWeight: 600,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {track.trackName}
                  </div>
                  <div
                    style={{
                      fontSize: 12,
                      color: '#aaa',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {track.artistName}
                  </div>
                </div>
              </button>
            </li>
          ))}
        </ul>
      )}

      {/* Empty state */}
      {!isLoading && query.trim() && results.length === 0 && !error && (
        <div style={{ fontSize: 13, color: '#666', paddingTop: 8 }}>No results found.</div>
      )}
    </div>
  );
}
