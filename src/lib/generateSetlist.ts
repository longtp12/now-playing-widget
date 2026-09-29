import { songKey, type RediscoverEntry } from './rediscoverIO';
import type { SimilarTrack, TopTrack } from './lastfm';

export type Seed =
  | { kind: 'song'; title: string; artist: string; album?: string; artUrl?: string | null }
  | { kind: 'artist'; artist: string };

export type CandidateSource = 'seed' | 'similar' | 'artist-top' | 'rediscover';

export interface Candidate {
  title: string;
  artist: string;
  album: string;
  /** null = not yet resolved to iTunes artwork. */
  artUrl: string | null;
  source: CandidateSource;
  /** 0–1 relevance within its own source. */
  score: number;
}

export interface EnabledSources {
  similar: boolean;
  artistTop: boolean;
  rediscover: boolean;
}

export const MIN_SONGS = 1;
export const MAX_SONGS = 50;
export const MAX_SEEDS = 3;

/** Share of the non-seed slots each source aims for, before renormalising over enabled sources. */
const SOURCE_WEIGHT = { similar: 0.5, 'artist-top': 0.25, rediscover: 0.25 } as const;
/** Round-robin order used when interleaving sources. */
const SOURCE_ORDER = ['similar', 'artist-top', 'rediscover'] as const;
type PoolSource = (typeof SOURCE_ORDER)[number];

export function seedKey(seed: Seed): string {
  return seed.kind === 'song' ? `song:${songKey(seed.title, seed.artist)}` : `artist:${seed.artist.trim().toLowerCase()}`;
}

export function seedsToCandidates(seeds: Seed[]): Candidate[] {
  const out: Candidate[] = [];
  for (const seed of seeds) {
    if (seed.kind !== 'song') continue;
    out.push({
      title: seed.title,
      artist: seed.artist,
      album: seed.album ?? '',
      artUrl: seed.artUrl ?? null,
      source: 'seed',
      score: 1,
    });
  }
  return out;
}

export function similarToCandidates(tracks: SimilarTrack[]): Candidate[] {
  return tracks.map((t) => ({
    title: t.title,
    artist: t.artist,
    album: '',
    artUrl: null,
    source: 'similar' as const,
    score: t.match,
  }));
}

export function topTracksToCandidates(tracks: TopTrack[]): Candidate[] {
  return tracks.map((t, i) => ({
    title: t.title,
    artist: t.artist,
    album: '',
    artUrl: null,
    source: 'artist-top' as const,
    score: 1 - i / Math.max(tracks.length, 1),
  }));
}

/** Expects `entries` oldest-played first (the order buildRediscoverList returns). */
export function rediscoverToCandidates(entries: RediscoverEntry[]): Candidate[] {
  return entries.map((e, i) => ({
    title: e.title,
    artist: e.artist,
    album: '',
    artUrl: e.artUrl,
    source: 'rediscover' as const,
    score: 1 - i / Math.max(entries.length, 1),
  }));
}

/** Splits `total` slots across sources by weight (largest-remainder), capped by what each has. */
function computeQuotas(total: number, available: Record<PoolSource, number>): Record<PoolSource, number> {
  const active = SOURCE_ORDER.filter((s) => available[s] > 0);
  const quotas: Record<PoolSource, number> = { similar: 0, 'artist-top': 0, rediscover: 0 };
  if (active.length === 0 || total <= 0) return quotas;

  const weightSum = active.reduce((sum, s) => sum + SOURCE_WEIGHT[s], 0);
  const exact = active.map((s) => ({ s, x: (total * SOURCE_WEIGHT[s]) / weightSum }));
  for (const { s, x } of exact) quotas[s] = Math.floor(x);
  let leftover = total - active.reduce((sum, s) => sum + quotas[s], 0);
  const byRemainder = [...exact].sort((a, b) => (b.x - Math.floor(b.x)) - (a.x - Math.floor(a.x)));
  for (const { s } of byRemainder) {
    if (leftover <= 0) break;
    quotas[s] += 1;
    leftover -= 1;
  }
  return quotas;
}

export interface SelectOptions {
  targetLength: number;
  /** songKeys to leave out (e.g. songs already in the live list). Seed songs are exempt. */
  excludeKeys: Set<string>;
  seeds: Seed[];
  enabled: EnabledSources;
  /** songKeys from the previous draft — still eligible, but less likely to be picked again. */
  avoidKeys?: Set<string>;
  /** Injectable for tests; defaults to Math.random. */
  random?: () => number;
}

/** Multiplier applied to a candidate's weight when it appeared in the previous draft. */
const REPEAT_PENALTY = 0.3;

/**
 * Picks up to `targetLength` songs from a mixed candidate pool:
 *   1. Seed songs go first (they count toward the total).
 *   2. Remaining slots are split across sources (~50% similar / 25% artist top tracks /
 *      25% rediscover, renormalised over enabled sources); unfilled quota spills to the
 *      other sources by score.
 *   3. No artist may exceed `ceil(target / 3)` songs (min 2), so a popular seed artist
 *      can't take over the list.
 *   4. Non-seed songs are interleaved source by source, and never put the same artist
 *      back to back when avoidable.
 *
 * Within each source, songs are drawn by weighted random sampling (higher score = more likely,
 * not guaranteed), so regenerating with the same inputs gives a different list. Songs listed in
 * `avoidKeys` are down-weighted to keep consecutive drafts fresh.
 *
 * May return fewer than `targetLength` when the pool is too small.
 */
export function selectCandidates(pool: Candidate[], opts: SelectOptions): Candidate[] {
  const { targetLength, excludeKeys, seeds, enabled, avoidKeys, random = Math.random } = opts;
  const perArtistCap = Math.max(2, Math.ceil(targetLength / 3));

  const seedCandidates: Candidate[] = [];
  const taken = new Set<string>();
  const artistCounts = new Map<string, number>();
  const bump = (artist: string) => {
    const k = artist.trim().toLowerCase();
    artistCounts.set(k, (artistCounts.get(k) ?? 0) + 1);
  };
  const artistFull = (artist: string) => (artistCounts.get(artist.trim().toLowerCase()) ?? 0) >= perArtistCap;

  for (const c of pool.filter((p) => p.source === 'seed')) {
    const key = songKey(c.title, c.artist);
    if (taken.has(key) || seedCandidates.length >= targetLength) continue;
    taken.add(key);
    bump(c.artist);
    seedCandidates.push(c);
  }

  // Artists the seeds point at — rediscover songs by these are preferred over unrelated ones.
  const related = new Set<string>();
  for (const seed of seeds) related.add(seed.artist.trim().toLowerCase());
  for (const c of pool) {
    if (c.source === 'similar' || c.source === 'artist-top') related.add(c.artist.trim().toLowerCase());
  }

  // Dedupe non-seed candidates, keeping the highest-scoring copy (but inheriting artwork if it has none).
  const best = new Map<string, Candidate>();
  for (const c of pool) {
    if (c.source === 'seed') continue;
    if (c.source === 'similar' && !enabled.similar) continue;
    if (c.source === 'artist-top' && !enabled.artistTop) continue;
    if (c.source === 'rediscover' && !enabled.rediscover) continue;
    const key = songKey(c.title, c.artist);
    if (taken.has(key) || excludeKeys.has(key)) continue;
    const existing = best.get(key);
    if (!existing) {
      best.set(key, c);
    } else {
      const winner = c.score > existing.score ? c : existing;
      const loser = winner === c ? existing : c;
      best.set(key, { ...winner, artUrl: winner.artUrl ?? loser.artUrl, album: winner.album || loser.album });
    }
  }

  const effectiveScore = (c: Candidate) =>
    c.source === 'rediscover' && related.has(c.artist.trim().toLowerCase()) ? c.score + 1 : c.score;

  // Weighted sampling without replacement (Efraimidis–Spirakis): sorting by random()^(1/weight)
  // descending draws candidates with probability proportional to weight.
  const sampleKey = new Map<Candidate, number>();
  for (const c of best.values()) {
    const repeat = avoidKeys?.has(songKey(c.title, c.artist)) ? REPEAT_PENALTY : 1;
    const weight = Math.max(effectiveScore(c), 0.05) * repeat;
    sampleKey.set(c, random() ** (1 / weight));
  }
  const bySampleKey = (a: Candidate, b: Candidate) => (sampleKey.get(b) ?? 0) - (sampleKey.get(a) ?? 0);

  const bySource: Record<PoolSource, Candidate[]> = { similar: [], 'artist-top': [], rediscover: [] };
  for (const c of best.values()) bySource[c.source as PoolSource].push(c);
  for (const s of SOURCE_ORDER) bySource[s].sort(bySampleKey);

  const slots = Math.max(0, targetLength - seedCandidates.length);
  const quotas = computeQuotas(slots, {
    similar: bySource.similar.length,
    'artist-top': bySource['artist-top'].length,
    rediscover: bySource.rediscover.length,
  });

  const chosen: Record<PoolSource, Candidate[]> = { similar: [], 'artist-top': [], rediscover: [] };
  const leftovers: Candidate[] = [];
  let chosenCount = 0;

  for (const s of SOURCE_ORDER) {
    for (const c of bySource[s]) {
      if (chosen[s].length < quotas[s] && !artistFull(c.artist)) {
        chosen[s].push(c);
        bump(c.artist);
        chosenCount += 1;
      } else {
        leftovers.push(c);
      }
    }
  }

  // Spill: fill any shortfall (empty sources, artist caps) from what's left, in sampled order.
  leftovers.sort(bySampleKey);
  for (const c of leftovers) {
    if (chosenCount >= slots) break;
    if (artistFull(c.artist)) continue;
    chosen[c.source as PoolSource].push(c);
    bump(c.artist);
    chosenCount += 1;
  }

  // Interleave sources round-robin, then avoid same-artist neighbours.
  const queues = SOURCE_ORDER.map((s) => [...chosen[s]]);
  const roundRobin: Candidate[] = [];
  while (queues.some((q) => q.length > 0)) {
    for (const q of queues) {
      const next = q.shift();
      if (next) roundRobin.push(next);
    }
  }

  const ordered: Candidate[] = [];
  let previousArtist = seedCandidates.at(-1)?.artist.trim().toLowerCase() ?? null;
  const remaining = [...roundRobin];
  while (remaining.length > 0) {
    let idx = remaining.findIndex((c) => c.artist.trim().toLowerCase() !== previousArtist);
    if (idx === -1) idx = 0;
    const [next] = remaining.splice(idx, 1);
    ordered.push(next);
    previousArtist = next.artist.trim().toLowerCase();
  }

  return [...seedCandidates, ...ordered];
}
