import type { SetlistSong, SongPlayHistoryEntry } from '../types/upnext';

export interface RediscoverEntry {
  title: string;
  artist: string;
  artUrl: string | null;
  /** Most recent playedAt across all logged plays of this song (ISO timestamp). */
  lastPlayedAt: string;
}

/** Case-insensitive title+artist identity used to dedupe songs across sources. */
export function songKey(title: string, artist: string): string {
  return `${title.trim().toLowerCase()}::${artist.trim().toLowerCase()}`;
}

/**
 * Groups history entries by title+artist (case-insensitive), keeping only the
 * most recent play per unique song, excludes anything already in the current
 * active set list, and sorts oldest-last-played first — the "haven't played
 * this in a while" order the Rediscover panel wants.
 */
export function buildRediscoverList(
  history: SongPlayHistoryEntry[],
  currentSongs: SetlistSong[],
): RediscoverEntry[] {
  const currentKeys = new Set(currentSongs.map((s) => songKey(s.title, s.artist)));
  const mostRecent = new Map<string, RediscoverEntry>();

  for (const entry of history) {
    const key = songKey(entry.title, entry.artist);
    const existing = mostRecent.get(key);
    if (!existing || new Date(entry.playedAt) > new Date(existing.lastPlayedAt)) {
      mostRecent.set(key, {
        title: entry.title,
        artist: entry.artist,
        artUrl: entry.artUrl,
        lastPlayedAt: entry.playedAt,
      });
    }
  }

  return Array.from(mostRecent.values())
    .filter((e) => !currentKeys.has(songKey(e.title, e.artist)))
    .sort((a, b) => new Date(a.lastPlayedAt).getTime() - new Date(b.lastPlayedAt).getTime());
}

/** Keeps entries whose title or artist contains every whitespace-separated term of `query` (case-insensitive). */
export function filterRediscoverList(entries: RediscoverEntry[], query: string): RediscoverEntry[] {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (terms.length === 0) return entries;
  return entries.filter((e) => {
    const haystack = `${e.title} ${e.artist}`.toLowerCase();
    return terms.every((t) => haystack.includes(t));
  });
}

export type RediscoverSort ='random' | 'oldest' | 'recent' | 'title' | 'artist';

export const REDISCOVER_SORT_LABELS: Record<RediscoverSort, string> = {
  random: 'Random',
  oldest: 'Longest ago',
  recent: 'Most recent',
  title: 'Title A–Z',
  artist: 'Artist A–Z',
};

/** Number of songs the Rediscover panel shows at a time. */
export const REDISCOVER_PAGE_SIZE = 10;

/**
 * Assigns each entry a random rank. Sorting by rank gives a shuffled order that stays
 * stable while the panel re-renders (or while entries are removed after being added to
 * the set list), and only changes when a new rank map is drawn.
 */
export function drawRandomRanks(entries: RediscoverEntry[]): Map<string, number> {
  return new Map(entries.map((e) => [songKey(e.title, e.artist), Math.random()]));
}

/** Returns a new array ordered by `sort`. `ranks` is only used for 'random'. */
export function sortRediscoverList(
  entries: RediscoverEntry[],
  sort: RediscoverSort,
  ranks: Map<string, number>,
): RediscoverEntry[] {
  const playedAt = (e: RediscoverEntry) => new Date(e.lastPlayedAt).getTime();
  const rank = (e: RediscoverEntry) => ranks.get(songKey(e.title, e.artist)) ?? 0;
  const byText = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: 'base' });
  const sorted = [...entries];
  switch (sort) {
    case 'random': return sorted.sort((a, b) => rank(a) - rank(b));
    case 'oldest': return sorted.sort((a, b) => playedAt(a) - playedAt(b));
    case 'recent': return sorted.sort((a, b) => playedAt(b) - playedAt(a));
    case 'title': return sorted.sort((a, b) => byText(a.title, b.title) || byText(a.artist, b.artist));
    case 'artist': return sorted.sort((a, b) => byText(a.artist, b.artist) || byText(a.title, b.title));
  }
}

/** Formats an ISO timestamp as a short relative string, e.g. "3 weeks ago". */
export function timeAgo(iso: string): string {
  const diffSec = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
  if (diffSec < 60) return 'just now';

  const units: [string, number][] = [
    ['year', 31536000],
    ['month', 2592000],
    ['week', 604800],
    ['day', 86400],
    ['hour', 3600],
    ['minute', 60],
  ];
  for (const [label, secs] of units) {
    const count = Math.floor(diffSec / secs);
    if (count >= 1) return `${count} ${label}${count === 1 ? '' : 's'} ago`;
  }
  return 'just now';
}
