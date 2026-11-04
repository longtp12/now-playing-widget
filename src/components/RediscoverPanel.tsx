import { useEffect, useState } from 'react';
import { RefreshCw, Search, X } from 'lucide-react';
import { useSongHistory } from '../hooks/useSongHistory';
import {
  REDISCOVER_PAGE_SIZE,
  REDISCOVER_SORT_LABELS,
  buildRediscoverList,
  drawRandomRanks,
  filterRediscoverList,
  songKey,
  sortRediscoverList,
  timeAgo,
  type RediscoverEntry,
  type RediscoverSort,
} from '../lib/rediscoverIO';
import type { SetlistSong, SongPlayHistoryEntry } from '../types/upnext';

const HISTORY_LIMIT = 300;
const SORT_OPTIONS = Object.keys(REDISCOVER_SORT_LABELS) as RediscoverSort[];
const ELLIPSIS = 'overflow-hidden text-ellipsis whitespace-nowrap';
const EMPTY_STATE = 'py-4 text-center text-xs text-[#555]';

export function RediscoverPanel({
  listId,
  currentSongs,
  onAddSong,
}: {
  /** Live set list; history is read from, and Rediscover only offers songs played in, this list. */
  readonly listId: number | null;
  readonly currentSongs: SetlistSong[];
  readonly onAddSong: (song: Omit<SetlistSong, 'id'>) => Promise<void>;
}) {
  const { getHistory } = useSongHistory(listId);
  const [history, setHistory] = useState<SongPlayHistoryEntry[] | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [addingKey, setAddingKey] = useState<string | null>(null);
  const [addError, setAddError] = useState<string | null>(null);

  // Random is the default; Refresh steps through the sorted pool 10 at a time.
  const [sort, setSort] = useState<RediscoverSort>('random');
  const [page, setPage] = useState(0);
  const [query, setQuery] = useState('');
  const [ranks, setRanks] = useState<Map<string, number>>(new Map());

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setIsLoading(true);
      setError(null);
      try {
        const entries = await getHistory(HISTORY_LIMIT);
        if (cancelled) return;
        setHistory(entries);
        setRanks(drawRandomRanks(buildRediscoverList(entries, [])));
      } catch {
        if (!cancelled) setError("Couldn't load history — please try again.");
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [getHistory]);

  async function handleAdd(entry: RediscoverEntry) {
    const key = songKey(entry.title, entry.artist);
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

  const pool = history === null ? [] : buildRediscoverList(history, currentSongs);
  const matches = filterRediscoverList(pool, query);
  const isSearching = query.trim() !== '';
  const ordered = sortRediscoverList(matches, sort, ranks);
  const pageCount = Math.max(1, Math.ceil(ordered.length / REDISCOVER_PAGE_SIZE));
  const safePage = Math.min(page, pageCount - 1);
  const start = safePage * REDISCOVER_PAGE_SIZE;
  const visible = ordered.slice(start, start + REDISCOVER_PAGE_SIZE);
  // Nothing new to show when everything fits on one page and the order is fixed.
  const canRefresh = matches.length > 0 && (sort === 'random' || pageCount > 1);

  function handleSortChange(next: RediscoverSort) {
    setSort(next);
    setPage(0);
  }

  function handleQueryChange(next: string) {
    setQuery(next);
    setPage(0);
  }

  function handleRefresh() {
    const next = safePage + 1;
    if (next < pageCount) {
      setPage(next);
      return;
    }
    // Reached the end of the pool: start over, with a fresh shuffle in random mode.
    setPage(0);
    if (sort === 'random') setRanks(drawRandomRanks(pool));
  }

  return (
    <div className="rounded-[10px] border border-[#2a2a2a] bg-[#161616] px-3.5 py-3">
      {isLoading && <div className={EMPTY_STATE}>Loading history…</div>}

      {!isLoading && error && <div className="py-4 text-center text-xs text-red-400">{error}</div>}

      {!isLoading && !error && history !== null && history.length === 0 && (
        <div className={EMPTY_STATE}>Mark a song Done during a stream to start building your history.</div>
      )}

      {!isLoading && !error && history !== null && history.length > 0 && pool.length === 0 && (
        <div className={EMPTY_STATE}>Every song you've played is already in the current set list.</div>
      )}

      {addError && <div className="mb-2 text-xs text-red-400">{addError}</div>}

      {!isLoading && !error && pool.length > 0 && (
        <>
          <div className="relative mb-2.5">
            <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[#666]" />
            <input
              type="text"
              value={query}
              onChange={(e) => handleQueryChange(e.target.value)}
              placeholder="Search your history by title or artist…"
              className="w-full rounded-md border border-[#444] bg-[#252525] py-1.5 pl-8 pr-8 text-xs text-white outline-none placeholder:text-[#666]"
            />
            {query && (
              <button
                onClick={() => handleQueryChange('')}
                title="Clear search"
                className="absolute right-1.5 top-1/2 flex size-5 -translate-y-1/2 cursor-pointer items-center justify-center rounded border-0 bg-transparent p-0 text-[#888]"
              >
                <X size={14} />
              </button>
            )}
          </div>

          <div className="mb-2.5 flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1.5 text-xs text-[#888]">
              Sort by
              <select
                value={sort}
                onChange={(e) => handleSortChange(e.target.value as RediscoverSort)}
                className="rounded-md border border-[#444] bg-[#252525] px-2 py-1 text-xs text-white outline-none"
              >
                {SORT_OPTIONS.map((option) => (
                  <option key={option} value={option}>{REDISCOVER_SORT_LABELS[option]}</option>
                ))}
              </select>
            </label>
            <button
              onClick={handleRefresh}
              disabled={!canRefresh}
              title="Show the next songs from your history"
              className="flex cursor-pointer items-center gap-1.5 rounded-md border border-white/[0.12] bg-transparent px-2.5 py-1 text-xs text-[#aaa] disabled:cursor-default disabled:text-[#444]"
            >
              <RefreshCw size={13} />
              Refresh
            </button>
            <span className="ml-auto text-[11px] text-[#666]">
              {visible.length === 0 ? '0' : `${start + 1}–${start + visible.length}`} of {matches.length}
              {isSearching && ` (${pool.length} total)`}
            </span>
          </div>

          {visible.length === 0 && <div className={EMPTY_STATE}>No songs match "{query.trim()}".</div>}

          <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
            {visible.map((entry) => {
              const key = songKey(entry.title, entry.artist);
              return (
                <li key={key} className="flex items-center gap-2.5 rounded-lg bg-[#1e1e1e] px-2.5 py-2">
                  {entry.artUrl ? (
                    <img src={entry.artUrl} alt="" className="size-[34px] shrink-0 rounded-[5px] object-cover" />
                  ) : (
                    <div className="size-[34px] shrink-0 rounded-[5px] bg-[#2a2a2a]" />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className={`text-[13px] font-semibold text-white ${ELLIPSIS}`}>{entry.title}</div>
                    <div className={`text-xs text-[#888] ${ELLIPSIS}`}>
                      {entry.artist} · last played {timeAgo(entry.lastPlayedAt)}
                    </div>
                  </div>
                  <button
                    onClick={() => handleAdd(entry)}
                    disabled={addingKey !== null}
                    className="shrink-0 cursor-pointer whitespace-nowrap rounded-md border border-green-500/35 bg-green-500/10 px-2.5 py-1 text-[11px] text-green-400 disabled:cursor-default"
                  >
                    {addingKey === key ? 'Adding…' : '+ Add to set list'}
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}
