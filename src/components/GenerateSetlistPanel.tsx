import { useState } from 'react';
import { Minus, Plus, Sparkles, X } from 'lucide-react';
import { useTrackSearch } from '../hooks/useTrackSearch';
import { useGenerateSetlist, type DraftSong } from '../hooks/useGenerateSetlist';
import { fetchArtistTopTracks } from '../lib/lastfm';
import { songKey } from '../lib/rediscoverIO';
import { mergeSongLists, upgradeArtUrl } from '../lib/setlistIO';
import { MAX_SEEDS, MAX_SONGS, MIN_SONGS, seedKey, type CandidateSource, type Seed } from '../lib/generateSetlist';
import type { ItunesTrack, SetlistSong } from '../types/upnext';

const DEFAULT_COUNT = 15;

// Full class strings (not built dynamically) so Tailwind can see and generate them.
const SOURCE_BADGE: Record<CandidateSource, { label: string; className: string }> = {
  seed: { label: 'Seed', className: 'border-violet-400/35 text-violet-400' },
  similar: { label: 'Similar', className: 'border-blue-400/35 text-blue-400' },
  'artist-top': { label: 'Top track', className: 'border-amber-500/35 text-amber-500' },
  rediscover: { label: 'Rediscover', className: 'border-green-400/35 text-green-400' },
};

const FIELD = 'min-w-0 rounded-md border bg-[#252525] px-2.5 py-1.5 text-[13px] text-white outline-none';
// Shape only — pair with a color set below (never two color sets, Tailwind can't guarantee which wins).
const GHOST_BASE =
  'cursor-pointer rounded-md border bg-transparent px-3 py-[5px] text-xs disabled:cursor-default disabled:opacity-40';
const GHOST_BUTTON = `${GHOST_BASE} border-white/15 text-[#aaa]`;
const GHOST_RED = `${GHOST_BASE} border-red-500/40 text-red-400`;
const GHOST_GREEN = `${GHOST_BASE} border-green-500/40 text-green-400`;
const STEPPER_BUTTON =
  'flex cursor-pointer rounded-md border border-white/15 bg-transparent p-1.5 text-[#aaa]';
const ELLIPSIS = 'overflow-hidden text-ellipsis whitespace-nowrap';

function parseCount(text: string): number | null {
  if (!/^\d+$/.test(text.trim())) return null;
  const n = Number.parseInt(text, 10);
  return n >= MIN_SONGS && n <= MAX_SONGS ? n : null;
}

function seedLabel(seed: Seed): string {
  return seed.kind === 'song' ? `${seed.title} — ${seed.artist}` : seed.artist;
}

function SectionLabel({ children }: { readonly children: React.ReactNode }) {
  return <div className="mb-1.5 text-[11px] font-bold uppercase tracking-wide text-[#777]">{children}</div>;
}

function Checkbox({
  label,
  checked,
  onChange,
}: {
  readonly label: string;
  readonly checked: boolean;
  readonly onChange: (v: boolean) => void;
}) {
  return (
    <label className="flex cursor-pointer items-center gap-1.5 text-xs text-[#bbb]">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}

export function GenerateSetlistPanel({
  listId,
  currentSongs,
  onReplaceSongs,
}: {
  readonly listId: number | null;
  readonly currentSongs: SetlistSong[];
  readonly onReplaceSongs: (next: SetlistSong[]) => Promise<void>;
}) {
  const { status, progress, draft, notes, error, generate, removeFromDraft, reset } = useGenerateSetlist(listId);

  const [seeds, setSeeds] = useState<Seed[]>([]);
  const [addMode, setAddMode] = useState<'song' | 'artist' | null>(null);
  const [songQuery, setSongQuery] = useState('');
  const { results: songResults, isLoading: songSearching } = useTrackSearch(addMode === 'song' ? songQuery : '');
  const [artistText, setArtistText] = useState('');
  const [artistChecking, setArtistChecking] = useState(false);
  const [seedError, setSeedError] = useState<string | null>(null);

  const [countText, setCountText] = useState(String(DEFAULT_COUNT));
  const [useSimilar, setUseSimilar] = useState(true);
  const [useArtistTop, setUseArtistTop] = useState(true);
  const [useRediscover, setUseRediscover] = useState(true);
  const [skipExisting, setSkipExisting] = useState(true);

  const [confirmReplace, setConfirmReplace] = useState(false);
  const [applying, setApplying] = useState(false);
  const [applyError, setApplyError] = useState<string | null>(null);
  const [applied, setApplied] = useState<string | null>(null);

  const count = parseCount(countText);
  const countInvalid = count === null;
  const busy = status === 'fetching' || status === 'resolving';
  const anySource = useSimilar || useArtistTop || useRediscover;
  const seedsFull = seeds.length >= MAX_SEEDS;
  const canGenerate = !busy && seeds.length > 0 && count !== null && anySource;

  function addSeed(seed: Seed) {
    if (seeds.length >= MAX_SEEDS || seeds.some((s) => seedKey(s) === seedKey(seed))) return;
    setSeeds((prev) => [...prev, seed]);
    setSeedError(null);
  }

  function handlePickSong(track: ItunesTrack) {
    addSeed({
      kind: 'song',
      title: track.trackName,
      artist: track.artistName,
      album: track.collectionName ?? '',
      artUrl: upgradeArtUrl(track.artworkUrl100),
    });
    setSongQuery('');
    setAddMode(null);
  }

  async function handleAddArtist() {
    const name = artistText.trim();
    if (!name) return;
    setArtistChecking(true);
    setSeedError(null);
    try {
      const top = await fetchArtistTopTracks(name, 1);
      if (top.length === 0) {
        setSeedError(`Last.fm doesn't know an artist called “${name}”.`);
        return;
      }
      addSeed({ kind: 'artist', artist: top[0].artist });
      setArtistText('');
      setAddMode(null);
    } catch (err) {
      setSeedError(err instanceof Error ? err.message : "Couldn't check that artist — please try again.");
    } finally {
      setArtistChecking(false);
    }
  }

  function seedFromList() {
    const fromList: Seed[] = currentSongs.slice(0, MAX_SEEDS).map((s) => ({
      kind: 'song',
      title: s.title,
      artist: s.artist,
      album: s.album,
      artUrl: s.artUrl,
    }));
    setSeeds(fromList);
    setSeedError(null);
  }

  function stepCount(delta: number) {
    const base = count ?? DEFAULT_COUNT;
    setCountText(String(Math.min(MAX_SONGS, Math.max(MIN_SONGS, base + delta))));
  }

  function handleGenerate() {
    if (!canGenerate || count === null) return;
    setApplied(null);
    setApplyError(null);
    setConfirmReplace(false);
    void generate(seeds, {
      count,
      enabled: { similar: useSimilar, artistTop: useArtistTop, rediscover: useRediscover },
      excludeKeys: skipExisting ? new Set(currentSongs.map((s) => songKey(s.title, s.artist))) : new Set(),
    });
  }

  function toSetlistSongs(songs: DraftSong[]): SetlistSong[] {
    // mergeSongLists assigns fresh ids, so the placeholder id here is never persisted.
    return songs.map(({ draftId: _draftId, source: _source, ...song }) => ({ ...song, id: '' }));
  }

  async function apply(mode: 'replace' | 'add') {
    setApplying(true);
    setApplyError(null);
    try {
      let toApply = draft;
      let skipped = 0;
      if (mode === 'add') {
        const existing = new Set(currentSongs.map((s) => songKey(s.title, s.artist)));
        toApply = draft.filter((s) => !existing.has(songKey(s.title, s.artist)));
        skipped = draft.length - toApply.length;
      }
      const incoming = toSetlistSongs(toApply);
      const next = mode === 'replace' ? mergeSongLists([], incoming) : mergeSongLists(currentSongs, incoming);
      await onReplaceSongs(next);
      const skippedNote = skipped > 0 ? ` (${skipped} already in the list skipped)` : '';
      setApplied(
        mode === 'replace'
          ? `Replaced the set list with ${toApply.length} songs.`
          : `Added ${toApply.length} songs to the set list${skippedNote}.`,
      );
      setConfirmReplace(false);
      reset();
    } catch {
      setApplyError("Couldn't update the set list — please try again.");
    } finally {
      setApplying(false);
    }
  }

  return (
    <div className="flex flex-col gap-3.5 rounded-[10px] border border-[#2a2a2a] bg-[#161616] px-3.5 py-3">
      {/* Seeds */}
      <div>
        <SectionLabel>Seeds ({seeds.length}/{MAX_SEEDS})</SectionLabel>
        {seeds.length > 0 && (
          <div className="mb-2 flex flex-wrap gap-1.5">
            {seeds.map((seed) => (
              <span
                key={seedKey(seed)}
                className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-violet-400/35 bg-violet-400/10 py-[3px] pr-1.5 pl-2.5 text-xs text-violet-300"
              >
                <span className="opacity-70">{seed.kind === 'song' ? '♪' : '👤'}</span>
                <span className={ELLIPSIS}>{seedLabel(seed)}</span>
                <button
                  onClick={() => setSeeds((prev) => prev.filter((s) => seedKey(s) !== seedKey(seed)))}
                  aria-label={`Remove seed ${seedLabel(seed)}`}
                  className="flex cursor-pointer border-0 bg-transparent p-0.5 text-inherit"
                >
                  <X size={13} />
                </button>
              </span>
            ))}
          </div>
        )}

        <div className="flex flex-wrap gap-1.5">
          <button className={GHOST_BUTTON} disabled={seedsFull} onClick={() => setAddMode(addMode === 'song' ? null : 'song')}>
            + Song
          </button>
          <button className={GHOST_BUTTON} disabled={seedsFull} onClick={() => setAddMode(addMode === 'artist' ? null : 'artist')}>
            + Artist
          </button>
          {currentSongs.length > 0 && (
            <button className={GHOST_BUTTON} onClick={seedFromList}>
              Use top of set list
            </button>
          )}
        </div>

        {addMode === 'song' && !seedsFull && (
          <div className="mt-2">
            <input
              autoFocus
              value={songQuery}
              onChange={(e) => setSongQuery(e.target.value)}
              placeholder="Search for a song…"
              className={`${FIELD} w-full border-[#444]`}
            />
            {songSearching && <div className="px-0.5 py-2 text-xs text-[#666]">Searching…</div>}
            {songResults.length > 0 && (
              <ul className="m-0 mt-1.5 flex max-h-56 list-none flex-col gap-1 overflow-y-auto p-0">
                {songResults.map((track) => (
                  <li key={track.trackId}>
                    <button
                      onClick={() => handlePickSong(track)}
                      className="flex w-full cursor-pointer items-center gap-2 rounded-md border-0 bg-[#1e1e1e] px-2 py-1.5 text-left text-white"
                    >
                      <img src={track.artworkUrl100} alt="" className="size-[30px] shrink-0 rounded" />
                      <span className="min-w-0">
                        <span className={`block text-[13px] ${ELLIPSIS}`}>{track.trackName}</span>
                        <span className={`block text-[11px] text-[#888] ${ELLIPSIS}`}>{track.artistName}</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {addMode === 'artist' && !seedsFull && (
          <form
            onSubmit={(e) => { e.preventDefault(); void handleAddArtist(); }}
            className="mt-2 flex gap-1.5"
          >
            <input
              autoFocus
              value={artistText}
              onChange={(e) => setArtistText(e.target.value)}
              placeholder="Artist name…"
              className={`${FIELD} flex-1 border-[#444]`}
            />
            <button type="submit" disabled={artistChecking || !artistText.trim()} className={GHOST_BUTTON}>
              {artistChecking ? 'Checking…' : 'Add'}
            </button>
          </form>
        )}

        {seedError && <div className="mt-1.5 text-xs text-red-400">{seedError}</div>}
      </div>

      {/* Options */}
      <div>
        <SectionLabel>Options</SectionLabel>
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <span className="text-xs text-[#bbb]">Number of songs</span>
          <button aria-label="Fewer songs" onClick={() => stepCount(-1)} className={STEPPER_BUTTON}>
            <Minus size={13} />
          </button>
          <input
            inputMode="numeric"
            value={countText}
            onChange={(e) => setCountText(e.target.value)}
            aria-label="Number of songs to generate"
            aria-invalid={countInvalid}
            className={`${FIELD} w-14 text-center ${countInvalid ? 'border-red-400' : 'border-[#444]'}`}
          />
          <button aria-label="More songs" onClick={() => stepCount(1)} className={STEPPER_BUTTON}>
            <Plus size={13} />
          </button>
          <span className={`text-[11px] ${countInvalid ? 'text-red-400' : 'text-[#666]'}`}>
            {countInvalid ? `Enter a whole number from ${MIN_SONGS} to ${MAX_SONGS}` : `${MIN_SONGS}–${MAX_SONGS}`}
          </span>
        </div>
        <div className="flex flex-wrap gap-x-4 gap-y-1.5">
          <Checkbox label="Similar tracks" checked={useSimilar} onChange={setUseSimilar} />
          <Checkbox label="Artist top tracks" checked={useArtistTop} onChange={setUseArtistTop} />
          <Checkbox label="Rediscover from history" checked={useRediscover} onChange={setUseRediscover} />
          <Checkbox label="Skip songs already in list" checked={skipExisting} onChange={setSkipExisting} />
        </div>
        {!anySource && <div className="mt-1.5 text-xs text-red-400">Turn on at least one source.</div>}
      </div>

      {/* Generate */}
      <div className="flex flex-wrap items-center gap-2.5">
        <button
          onClick={handleGenerate}
          disabled={!canGenerate}
          className={`inline-flex items-center gap-1.5 rounded-md border px-3.5 py-1.5 text-xs ${
            canGenerate
              ? 'cursor-pointer border-violet-400/45 bg-violet-400/15 text-violet-300'
              : 'cursor-default border-white/10 bg-transparent text-[#444]'
          }`}
        >
          <Sparkles size={14} />
          {status === 'done' ? 'Regenerate' : 'Generate'}
        </button>
        {busy && (
          <>
            <span className="text-xs text-[#888]">{progress}</span>
            <button className={GHOST_BUTTON} onClick={reset}>Cancel</button>
          </>
        )}
      </div>

      {error && <div className="text-xs text-red-400">{error}</div>}
      {notes.length > 0 && (
        <ul className="m-0 flex flex-col gap-0.5 pl-4 text-xs text-neutral-400">
          {notes.map((n) => <li key={n}>{n}</li>)}
        </ul>
      )}
      {applied && <div className="text-xs text-green-400">{applied}</div>}

      {/* Draft */}
      {draft.length > 0 && (
        <div>
          <SectionLabel>Draft — {draft.length} song{draft.length === 1 ? '' : 's'}</SectionLabel>
          <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
            {draft.map((song) => {
              const badge = SOURCE_BADGE[song.source];
              return (
                <li key={song.draftId} className="flex items-center gap-2.5 rounded-lg bg-[#1e1e1e] px-2.5 py-2">
                  {song.artUrl ? (
                    <img src={song.artUrl} alt="" className="size-[34px] shrink-0 rounded-[5px] object-cover" />
                  ) : (
                    <div className="size-[34px] shrink-0 rounded-[5px] bg-[#2a2a2a]" />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className={`text-[13px] font-semibold text-white ${ELLIPSIS}`}>{song.title}</div>
                    <div className={`text-xs text-[#888] ${ELLIPSIS}`}>{song.artist}</div>
                  </div>
                  <span className={`shrink-0 whitespace-nowrap rounded-full border px-[7px] py-px text-[10px] ${badge.className}`}>
                    {badge.label}
                  </span>
                  <button
                    onClick={() => removeFromDraft(song.draftId)}
                    aria-label={`Remove ${song.title} from draft`}
                    className="flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-[5px] border border-white/10 bg-transparent text-[#888] sm:size-[26px]"
                  >
                    <X size={14} />
                  </button>
                </li>
              );
            })}
          </ul>

          <div className="mt-2.5 flex flex-wrap gap-2">
            <button
              onClick={() => (currentSongs.length > 0 ? setConfirmReplace(true) : void apply('replace'))}
              disabled={applying}
              className={GHOST_RED}
            >
              Replace list
            </button>
            <button
              onClick={() => void apply('add')}
              disabled={applying}
              className={GHOST_GREEN}
            >
              {applying ? 'Saving…' : 'Add to existing'}
            </button>
          </div>

          {confirmReplace && (
            <div className="mt-2.5 rounded-lg border border-red-500/35 bg-[#1e1414] px-3 py-2.5">
              <div className="mb-2 text-xs text-neutral-300">
                This replaces the <strong className="text-white">{currentSongs.length}</strong> song{currentSongs.length === 1 ? '' : 's'} in the live set list — the overlays update immediately.
              </div>
              <div className="flex gap-2">
                <button onClick={() => void apply('replace')} disabled={applying} className={GHOST_RED}>
                  {applying ? 'Replacing…' : 'Yes, replace'}
                </button>
                <button onClick={() => setConfirmReplace(false)} disabled={applying} className={GHOST_BUTTON}>Cancel</button>
              </div>
            </div>
          )}
          {applyError && <div className="mt-2 text-xs text-red-400">{applyError}</div>}
        </div>
      )}
    </div>
  );
}
