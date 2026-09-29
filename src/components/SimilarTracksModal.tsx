import { useEffect, useState } from 'react';
import { useSimilarTracks, type SimilarTrack } from '../hooks/useSimilarTracks';
import { songKey } from '../lib/rediscoverIO';
import { resolveToSetlistSong } from '../lib/resolveSong';
import type { SetlistSong } from '../types/upnext';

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
      const resolved = await resolveToSetlistSong(suggestion.title, suggestion.artist);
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
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-4"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Similar to ${song.title} — ${song.artist}`}
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[80vh] w-full max-w-[420px] flex-col overflow-hidden rounded-xl border border-[#2a2a2a] bg-[#1a1a1a]"
      >
        <div className="flex items-center justify-between border-b border-[#262626] px-4 py-3.5">
          <div className="min-w-0">
            <div className="text-[13px] font-bold text-white">Similar to {song.title}</div>
            <div className="text-xs text-[#888]">{song.artist}</div>
          </div>
          <button
            onClick={onClose}
            aria-label="Close"
            className="shrink-0 cursor-pointer border-none bg-transparent px-1 text-lg leading-none text-[#888]"
          >
            ×
          </button>
        </div>

        <div className="overflow-y-auto p-2.5">
          {isLoading && <div className="py-5 text-center text-xs text-[#666]">Loading…</div>}

          {!isLoading && error && <div className="py-5 text-center text-xs text-[#f87171]">{error}</div>}

          {!isLoading && !error && filtered.length === 0 && (
            <div className="py-5 text-center text-xs text-[#555]">No similar tracks found.</div>
          )}

          {!isLoading && !error && filtered.length > 0 && (
            <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
              {filtered.map((track) => {
                const key = songKey(track.title, track.artist);
                const isResolving = resolvingKey === key;
                const busy = resolvingKey !== null;
                return (
                  <li key={key}>
                    <button
                      onClick={() => handleSelect(track)}
                      disabled={busy}
                      className={`flex w-full items-center gap-2.5 rounded-lg border border-[#262626] bg-transparent px-2.5 py-2 text-left text-white ${
                        busy ? 'cursor-default' : 'cursor-pointer'
                      } ${busy && !isResolving ? 'opacity-40' : 'opacity-100'}`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[13px] font-semibold">{track.title}</div>
                        <div className="truncate text-xs text-[#888]">{track.artist}</div>
                      </div>
                      <span className="shrink-0 text-[10px] text-[#555]">
                        {isResolving ? 'Adding…' : matchLabel(track.match)}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}

          {addError && <div className="px-1 pt-2 pb-0.5 text-xs text-[#f87171]">{addError}</div>}
        </div>
      </div>
    </div>
  );
}
