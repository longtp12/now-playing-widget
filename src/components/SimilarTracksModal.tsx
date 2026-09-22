import { useEffect, useState } from 'react';
import { useSimilarTracks, type SimilarTrack } from '../hooks/useSimilarTracks';
import { searchTracks } from '../hooks/useTrackSearch';
import { upgradeArtUrl } from '../lib/setlistIO';
import type { SetlistSong } from '../types/upnext';

function songKey(title: string, artist: string): string {
  return `${title.trim().toLowerCase()}::${artist.trim().toLowerCase()}`;
}

function matchLabel(match: number): string {
  return `${Math.round(match * 100)}% match`;
}

export function SimilarTracksModal({
  song,
  existingSongs,
  onClose,
  onAdd,
}: {
  readonly song: SetlistSong;
  readonly existingSongs: SetlistSong[];
  readonly onClose: () => void;
  readonly onAdd: (song: Omit<SetlistSong, 'id'>) => Promise<void>;
}) {
  const { results, isLoading, error } = useSimilarTracks(song.title, song.artist);
  const [resolvingKey, setResolvingKey] = useState<string | null>(null);
  const [addError, setAddError] = useState<string | null>(null);

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  const existingKeys = new Set(existingSongs.map((s) => songKey(s.title, s.artist)));
  const filtered = results.filter((r) => !existingKeys.has(songKey(r.title, r.artist)));

  async function handleSelect(suggestion: SimilarTrack) {
    const key = songKey(suggestion.title, suggestion.artist);
    setResolvingKey(key);
    setAddError(null);
    try {
      let resolved: Omit<SetlistSong, 'id'>;
      try {
        const matches = await searchTracks(`${suggestion.title} ${suggestion.artist}`);
        const top = matches[0];
        resolved = top
          ? {
              title: top.trackName,
              artist: top.artistName,
              album: top.collectionName ?? '',
              artUrl: upgradeArtUrl(top.artworkUrl100),
              isSecret: false,
            }
          : { title: suggestion.title, artist: suggestion.artist, album: '', artUrl: null, isSecret: false };
      } catch {
        // iTunes resolution failed — fall back to the raw Last.fm suggestion, no artwork
        resolved = { title: suggestion.title, artist: suggestion.artist, album: '', artUrl: null, isSecret: false };
      }
      await onAdd(resolved);
      onClose();
    } catch {
      setAddError('Could not add that song — please try again.');
    } finally {
      setResolvingKey(null);
    }
  }

  return (
    <div
      role="presentation"
      onClick={onClose}
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(0,0,0,0.6)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 100,
        padding: 16,
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Similar to ${song.title} — ${song.artist}`}
        onClick={(e) => e.stopPropagation()}
        style={{
          background: '#1a1a1a',
          border: '1px solid #2a2a2a',
          borderRadius: 12,
          width: '100%',
          maxWidth: 420,
          maxHeight: '80vh',
          overflow: 'hidden',
          display: 'flex',
          flexDirection: 'column',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '14px 16px',
            borderBottom: '1px solid #262626',
          }}
        >
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 13, fontWeight: 700, color: '#fff' }}>Similar to {song.title}</div>
            <div style={{ fontSize: 12, color: '#888' }}>{song.artist}</div>
          </div>
          <button
            onClick={onClose}
            aria-label="Close"
            style={{
              background: 'transparent',
              border: 'none',
              color: '#888',
              fontSize: 18,
              cursor: 'pointer',
              lineHeight: 1,
              padding: '0 4px',
              flexShrink: 0,
            }}
          >
            ×
          </button>
        </div>

        <div style={{ overflowY: 'auto', padding: 10 }}>
          {isLoading && (
            <div style={{ textAlign: 'center', color: '#666', fontSize: 12, padding: '20px 0' }}>Loading…</div>
          )}

          {!isLoading && error && (
            <div style={{ textAlign: 'center', color: '#f87171', fontSize: 12, padding: '20px 0' }}>{error}</div>
          )}

          {!isLoading && !error && filtered.length === 0 && (
            <div style={{ textAlign: 'center', color: '#555', fontSize: 12, padding: '20px 0' }}>
              No similar tracks found.
            </div>
          )}

          {!isLoading && !error && filtered.length > 0 && (
            <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
              {filtered.map((track) => {
                const key = songKey(track.title, track.artist);
                const isResolving = resolvingKey === key;
                return (
                  <li key={key}>
                    <button
                      onClick={() => handleSelect(track)}
                      disabled={resolvingKey !== null}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 10,
                        width: '100%',
                        background: 'transparent',
                        border: '1px solid #262626',
                        borderRadius: 8,
                        padding: '8px 10px',
                        cursor: resolvingKey !== null ? 'default' : 'pointer',
                        textAlign: 'left',
                        color: '#fff',
                        opacity: resolvingKey !== null && !isResolving ? 0.4 : 1,
                      }}
                    >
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
                          {track.title}
                        </div>
                        <div
                          style={{
                            fontSize: 12,
                            color: '#888',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {track.artist}
                        </div>
                      </div>
                      <span style={{ fontSize: 10, color: '#555', flexShrink: 0 }}>
                        {isResolving ? 'Adding…' : matchLabel(track.match)}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}

          {addError && (
            <div style={{ color: '#f87171', fontSize: 12, padding: '8px 4px 2px' }}>{addError}</div>
          )}
        </div>
      </div>
    </div>
  );
}
