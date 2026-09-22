import { useEffect, useState } from 'react';
import { useSongHistory } from '../hooks/useSongHistory';
import { buildRediscoverList, timeAgo, type RediscoverEntry } from '../lib/rediscoverIO';
import type { SetlistSong, SongPlayHistoryEntry } from '../types/upnext';

const HISTORY_LIMIT = 300;

export function RediscoverPanel({
  currentSongs,
  onAddSong,
}: {
  readonly currentSongs: SetlistSong[];
  readonly onAddSong: (song: Omit<SetlistSong, 'id'>) => Promise<void>;
}) {
  const { getHistory } = useSongHistory();
  const [history, setHistory] = useState<SongPlayHistoryEntry[] | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [addingKey, setAddingKey] = useState<string | null>(null);
  const [addError, setAddError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setIsLoading(true);
      setError(null);
      try {
        const entries = await getHistory(HISTORY_LIMIT);
        if (!cancelled) setHistory(entries);
      } catch {
        if (!cancelled) setError("Couldn't load history — please try again.");
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleAdd(entry: RediscoverEntry) {
    const key = `${entry.title}::${entry.artist}`;
    setAddingKey(key);
    setAddError(null);
    try {
      await onAddSong({ title: entry.title, artist: entry.artist, album: '', artUrl: entry.artUrl, isSecret: false });
    } catch {
      setAddError(`Couldn't add "${entry.title}" — please try again.`);
    } finally {
      setAddingKey(null);
    }
  }

  const rediscoverList = history === null ? [] : buildRediscoverList(history, currentSongs);

  return (
    <div style={{ background: '#161616', border: '1px solid #2a2a2a', borderRadius: 10, padding: '12px 14px' }}>
      {isLoading && (
        <div style={{ textAlign: 'center', color: '#666', fontSize: 12, padding: '16px 0' }}>Loading history…</div>
      )}

      {!isLoading && error && (
        <div style={{ textAlign: 'center', color: '#f87171', fontSize: 12, padding: '16px 0' }}>{error}</div>
      )}

      {!isLoading && !error && history !== null && history.length === 0 && (
        <div style={{ textAlign: 'center', color: '#555', fontSize: 12, padding: '16px 0' }}>
          Mark a song Done during a stream to start building your history.
        </div>
      )}

      {!isLoading && !error && history !== null && history.length > 0 && rediscoverList.length === 0 && (
        <div style={{ textAlign: 'center', color: '#555', fontSize: 12, padding: '16px 0' }}>
          Every song you've played is already in the current set list.
        </div>
      )}

      {addError && (
        <div style={{ color: '#f87171', fontSize: 12, marginBottom: 8 }}>{addError}</div>
      )}

      {!isLoading && !error && rediscoverList.length > 0 && (
        <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
          {rediscoverList.map((entry) => {
            const key = `${entry.title}::${entry.artist}`;
            return (
              <li
                key={key}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 10,
                  background: '#1e1e1e',
                  borderRadius: 8,
                  padding: '8px 10px',
                }}
              >
                {entry.artUrl ? (
                  <img
                    src={entry.artUrl}
                    alt=""
                    style={{ width: 34, height: 34, borderRadius: 5, objectFit: 'cover', flexShrink: 0 }}
                  />
                ) : (
                  <div style={{ width: 34, height: 34, borderRadius: 5, background: '#2a2a2a', flexShrink: 0 }} />
                )}
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div
                    style={{
                      fontSize: 13,
                      fontWeight: 600,
                      color: '#fff',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {entry.title}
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
                    {entry.artist} · last played {timeAgo(entry.lastPlayedAt)}
                  </div>
                </div>
                <button
                  onClick={() => handleAdd(entry)}
                  disabled={addingKey !== null}
                  style={{
                    background: 'rgba(34,197,94,0.12)',
                    border: '1px solid rgba(34,197,94,0.35)',
                    borderRadius: 6,
                    color: '#4ade80',
                    fontSize: 11,
                    padding: '4px 10px',
                    cursor: addingKey !== null ? 'default' : 'pointer',
                    flexShrink: 0,
                    whiteSpace: 'nowrap',
                  }}
                >
                  {addingKey === key ? 'Adding…' : '+ Add to set list'}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
