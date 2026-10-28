import { useState, useRef, useCallback, useEffect } from 'react';
import { useSongHistory } from './useSongHistory';
import { fetchSimilarTracks, fetchArtistTopTracks, MISSING_API_KEY_MESSAGE } from '../lib/lastfm';
import { buildRediscoverList, songKey } from '../lib/rediscoverIO';
import { resolveToSetlistSong } from '../lib/resolveSong';
import {
  selectCandidates,
  seedsToCandidates,
  similarToCandidates,
  topTracksToCandidates,
  rediscoverToCandidates,
  type Candidate,
  type CandidateSource,
  type EnabledSources,
  type Seed,
} from '../lib/generateSetlist';
import type { SetlistSong } from '../types/upnext';

const HISTORY_LIMIT = 300;
const RESOLVE_CONCURRENCY = 4;

export type GenerateStatus = 'idle' | 'fetching' | 'resolving' | 'done' | 'error';

export type DraftSong = Omit<SetlistSong, 'id'> & {
  /** Stable key for React lists and per-row removal (the draft has no set list id yet). */
  draftId: string;
  source: CandidateSource;
};

export interface GenerateOptions {
  count: number;
  enabled: EnabledSources;
  /** songKeys to leave out, typically what's already in the live list. */
  excludeKeys: Set<string>;
}

export interface UseGenerateSetlistResult {
  status: GenerateStatus;
  /** Human-readable progress while fetching/resolving. */
  progress: string | null;
  draft: DraftSong[];
  /** Non-fatal messages (a seed with no data, short results, history unavailable…). */
  notes: string[];
  error: string | null;
  generate: (seeds: Seed[], options: GenerateOptions) => Promise<void>;
  removeFromDraft: (draftId: string) => void;
  /** Cancels any in-flight generation and clears the draft. */
  reset: () => void;
}

/** Runs `worker` over `items` with at most `limit` in flight, preserving result order. */
async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  async function run() {
    while (next < items.length) {
      const i = next++;
      results[i] = await worker(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
  return results;
}

/** `listId` scopes the play history used to rank/exclude songs to the live set list. */
export function useGenerateSetlist(listId: number | null): UseGenerateSetlistResult {
  const { getHistory } = useSongHistory(listId);
  const [status, setStatus] = useState<GenerateStatus>('idle');
  const [progress, setProgress] = useState<string | null>(null);
  const [draft, setDraft] = useState<DraftSong[]>([]);
  const [notes, setNotes] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  // songKeys of the last finished draft, so Regenerate can steer away from repeating it.
  const lastDraftKeysRef = useRef<Set<string>>(new Set());

  useEffect(() => () => abortRef.current?.abort(), []);

  const reset = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setStatus('idle');
    setProgress(null);
    setDraft([]);
    setNotes([]);
    setError(null);
    lastDraftKeysRef.current = new Set();
  }, []);

  const removeFromDraft = useCallback((draftId: string) => {
    setDraft((prev) => prev.filter((s) => s.draftId !== draftId));
  }, []);

  const generate = useCallback(async (seeds: Seed[], options: GenerateOptions) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const { signal } = controller;
    const { count, enabled, excludeKeys } = options;

    setStatus('fetching');
    setProgress('Finding songs…');
    setDraft([]);
    setNotes([]);
    setError(null);

    if (seeds.length === 0) {
      setStatus('error');
      setError('Add at least one seed song or artist first.');
      return;
    }

    const collectedNotes: string[] = [];
    const perSeedLimit = Math.min(100, Math.max(20, Math.ceil((count * 3) / seeds.length)));
    const artistNames = [...new Map(seeds.map((s) => [s.artist.trim().toLowerCase(), s.artist])).values()];

    try {
      const tasks: Promise<Candidate[]>[] = [];
      const labels: string[] = [];

      if (enabled.similar) {
        for (const seed of seeds) {
          if (seed.kind !== 'song') continue;
          labels.push(`similar to “${seed.title}”`);
          tasks.push(fetchSimilarTracks(seed.title, seed.artist, perSeedLimit, signal).then(similarToCandidates));
        }
      }
      if (enabled.artistTop) {
        for (const artist of artistNames) {
          labels.push(`top tracks by ${artist}`);
          tasks.push(fetchArtistTopTracks(artist, perSeedLimit, signal).then(topTracksToCandidates));
        }
      }
      if (enabled.rediscover) {
        labels.push('play history');
        tasks.push(
          getHistory(HISTORY_LIMIT).then((history) => rediscoverToCandidates(buildRediscoverList(history, []))),
        );
      }

      const settled = await Promise.allSettled(tasks);
      if (signal.aborted) return;

      const pool: Candidate[] = seedsToCandidates(seeds);
      settled.forEach((result, i) => {
        if (result.status === 'fulfilled') {
          if (result.value.length === 0 && labels[i] !== 'play history') {
            collectedNotes.push(`Last.fm has no ${labels[i]}.`);
          }
          pool.push(...result.value);
          return;
        }
        if (result.reason instanceof Error && result.reason.message === MISSING_API_KEY_MESSAGE) return;
        collectedNotes.push(`Couldn't load ${labels[i]}.`);
      });

      const missingKey = settled.some(
        (r) => r.status === 'rejected' && r.reason instanceof Error && r.reason.message === MISSING_API_KEY_MESSAGE,
      );
      if (missingKey && pool.every((c) => c.source === 'seed' || c.source === 'rediscover')) {
        collectedNotes.push(MISSING_API_KEY_MESSAGE);
      }

      const selected = selectCandidates(pool, { targetLength: count, excludeKeys, seeds, enabled, avoidKeys: lastDraftKeysRef.current });
      const nonSeed = selected.filter((c) => c.source !== 'seed');
      if (nonSeed.length === 0) {
        setStatus('error');
        setNotes(collectedNotes);
        setError('No songs found for those seeds. Try different seeds or enable more sources.');
        setProgress(null);
        return;
      }

      // Resolve anything without artwork to clean iTunes metadata.
      setStatus('resolving');
      const toResolve = selected.filter((c) => c.artUrl === null);
      let done = 0;
      setProgress(toResolve.length > 0 ? `Resolving 0/${toResolve.length}…` : null);
      const resolved = await mapWithConcurrency(selected, RESOLVE_CONCURRENCY, async (c) => {
        if (c.artUrl !== null) {
          return { song: { title: c.title, artist: c.artist, album: c.album, artUrl: c.artUrl, isSecret: false }, source: c.source };
        }
        const song = await resolveToSetlistSong(c.title, c.artist, signal);
        done += 1;
        if (!signal.aborted) setProgress(`Resolving ${done}/${toResolve.length}…`);
        return { song, source: c.source };
      });
      if (signal.aborted) return;

      // iTunes may canonicalise a title into something we already picked — drop those repeats.
      const seen = new Set<string>();
      const nextDraft: DraftSong[] = [];
      for (const { song, source } of resolved) {
        const key = songKey(song.title, song.artist);
        if (seen.has(key)) continue;
        seen.add(key);
        nextDraft.push({ ...song, source, draftId: `${key}#${nextDraft.length}` });
      }

      if (nextDraft.length < count) {
        collectedNotes.push(`Only found ${nextDraft.length} of ${count} songs — try more seeds or enable more sources.`);
      }

      lastDraftKeysRef.current = seen;
      setDraft(nextDraft);
      setNotes(collectedNotes);
      setStatus('done');
      setProgress(null);
    } catch (err) {
      if (signal.aborted || (err as Error).name === 'AbortError') return;
      console.error('[useGenerateSetlist] generation failed:', err);
      setStatus('error');
      setProgress(null);
      setError('Something went wrong while generating — please try again.');
    }
  }, [getHistory]);

  return { status, progress, draft, notes, error, generate, removeFromDraft, reset };
}
