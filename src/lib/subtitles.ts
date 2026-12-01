import type { MkvTextTrack } from './mkvSubtitles';
import type { Cue } from '../types/cue';
import type { CueSubtitles, SongSubtitles, SubtitleEvent, SubtitleStyle, SubtitleTrack } from '../types/subtitles';

/** Subtitle files the panel accepts besides a video. */
export const SUBTITLE_FILE_ACCEPT = '.ass,.ssa,.srt,.vtt';

export function isSubtitleFile(file: File): boolean {
  return /\.(ass|ssa|srt|vtt)$/i.test(file.name);
}

/** A line that lost its end time (a SimpleBlock with no duration) stays up at most this long. */
const MAX_OPEN_ENDED_MS = 8_000;

// ── ASS text ──────────────────────────────────────────────────────────────────

/** ASS (v4+) numpad alignment 7–9, or SSA (v4) 5–7, puts a line at the top. */
function isTopAlignment(alignment: number, legacy: boolean): boolean {
  return legacy ? alignment >= 5 && alignment <= 7 : alignment >= 7 && alignment <= 9;
}

interface AssHeader {
  /** Style name → shown at the top. */
  topStyles: Set<string>;
  legacy: boolean;
}

/** Reads the [V4+ Styles] / [V4 Styles] section of an ASS / SSA script header. */
export function parseAssHeader(text: string): AssHeader {
  const topStyles = new Set<string>();
  let legacy = false;
  let section = '';
  let format: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('[')) {
      section = line.toLowerCase();
      if (section === '[v4 styles]') legacy = true;
      format = [];
      continue;
    }
    if (!section.includes('styles')) continue;
    const colon = line.indexOf(':');
    if (colon < 0) continue;
    const key = line.slice(0, colon).trim().toLowerCase();
    const values = line.slice(colon + 1).split(',').map((v) => v.trim());
    if (key === 'format') format = values.map((v) => v.toLowerCase());
    if (key === 'style' && format.length) {
      const name = values[format.indexOf('name')] ?? '';
      const alignment = Number(values[format.indexOf('alignment')]);
      if (name && isTopAlignment(alignment, legacy)) topStyles.add(name);
    }
  }
  return { topStyles, legacy };
}

/**
 * ASS dialogue text → plain text. Override blocks (`{\b1}`, karaoke `{\k20}`, `{\an8}`)
 * are dropped, `\N` becomes a line break, and vector drawings (`{\p1}m 0 0 l …`) are
 * removed entirely. Returns the text and whether an `\an` / `\a` tag moved it to the top.
 */
export function cleanAssText(text: string, legacy = false): { text: string; top: boolean | null } {
  let top: boolean | null = null;
  const an = /\\an([1-9])/.exec(text);
  if (an) top = Number(an[1]) >= 7;
  else {
    const a = /\\a([1-9]|1[01])(?![a-z])/.exec(text);
    if (a) top = isTopAlignment(Number(a[1]), true);
  }

  // Text between {\p1} and {\p0} is a vector drawing, not words.
  let out = '';
  let drawing = false;
  const parts = text.split(/(\{[^}]*\})/);
  for (const part of parts) {
    if (part.startsWith('{') && part.endsWith('}')) {
      const p = /\\p(\d+)/.exec(part);
      if (p) drawing = Number(p[1]) > 0;
      continue;
    }
    if (!drawing) out += part;
  }

  out = out
    .replace(/\\N/g, '\n')
    .replace(/\\n/g, legacy ? '\n' : ' ')
    .replace(/\\h/g, ' ')
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
  return { text: out, top };
}

// ── Building tracks ───────────────────────────────────────────────────────────

interface RawEvent extends SubtitleEvent {
  /** Tie-breaker for lines that start together (ASS ReadOrder / file order). */
  order: number;
}

/** Sorts, then drops exact duplicates (layered glow / shadow copies of one line). */
function finishEvents(raw: RawEvent[]): SubtitleEvent[] {
  raw.sort((a, b) => a.startMs - b.startMs || a.order - b.order);
  const seen = new Set<string>();
  const events: SubtitleEvent[] = [];
  for (const e of raw) {
    const key = `${e.startMs}|${e.endMs}|${e.top}|${e.text}`;
    if (seen.has(key)) continue;
    seen.add(key);
    events.push({ startMs: e.startMs, endMs: e.endMs, text: e.text, style: e.style, top: e.top });
  }
  return events;
}

/** Gives open-ended lines an end: the next line's start, capped. */
function closeOpenEnded(starts: number[], index: number): number {
  const start = starts[index];
  const next = starts.slice(index + 1).find((s) => s > start);
  return Math.min(start + MAX_OPEN_ENDED_MS, next ?? Infinity);
}

/** One MKV text track (as read by `extractMkvSubtitles`) → subtitle events. */
export function mkvTrackToEvents(track: MkvTextTrack): SubtitleEvent[] {
  const raw: RawEvent[] = [];
  const starts = track.blocks.map((b) => b.startMs);
  if (track.kind === 'ass' || track.kind === 'ssa') {
    const header = parseAssHeader(track.codecPrivate);
    track.blocks.forEach((block, i) => {
      // ReadOrder, Layer/Marked, Style, Name, MarginL, MarginR, MarginV, Effect, Text
      const fields = block.payload.split(',');
      if (fields.length < 9) return;
      const style = fields[2].trim();
      const { text, top } = cleanAssText(fields.slice(8).join(','), header.legacy);
      if (!text) return;
      raw.push({
        startMs: block.startMs,
        endMs: block.startMs + (block.durationMs ?? closeOpenEnded(starts, i) - block.startMs),
        text,
        style,
        top: top ?? header.topStyles.has(style),
        order: Number(fields[0]) || i,
      });
    });
  } else {
    track.blocks.forEach((block, i) => {
      const { text, top } = cleanCueText(block.payload);
      if (!text) return;
      raw.push({
        startMs: block.startMs,
        endMs: block.startMs + (block.durationMs ?? closeOpenEnded(starts, i) - block.startMs),
        text,
        style: '',
        top: top ?? false,
        order: i,
      });
    });
  }
  return finishEvents(raw);
}

// ── Standalone files ──────────────────────────────────────────────────────────

/** `H:MM:SS.cc` (ASS) → ms. */
function parseAssTime(value: string): number | null {
  const m = /^(\d+):(\d{1,2}):(\d{1,2})(?:[.,](\d{1,3}))?$/.exec(value.trim());
  if (!m) return null;
  const frac = m[4] ? Number(m[4].padEnd(3, '0')) : 0;
  return ((Number(m[1]) * 60 + Number(m[2])) * 60 + Number(m[3])) * 1000 + frac;
}

export function parseAssFile(text: string): SubtitleEvent[] {
  const header = parseAssHeader(text);
  const raw: RawEvent[] = [];
  let section = '';
  let format: string[] = [];
  let order = 0;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line.startsWith('[')) {
      section = line.toLowerCase();
      continue;
    }
    if (section !== '[events]') continue;
    const colon = line.indexOf(':');
    if (colon < 0) continue;
    const key = line.slice(0, colon).trim().toLowerCase();
    const rest = line.slice(colon + 1).trimStart();
    if (key === 'format') {
      format = rest.split(',').map((v) => v.trim().toLowerCase());
      continue;
    }
    if (key !== 'dialogue' || !format.length) continue;
    const fields = rest.split(',');
    const textIndex = format.indexOf('text');
    if (textIndex < 0 || fields.length < format.length) continue;
    const field = (name: string) => fields[format.indexOf(name)]?.trim() ?? '';
    const startMs = parseAssTime(field('start'));
    const endMs = parseAssTime(field('end'));
    if (startMs === null || endMs === null || endMs <= startMs) continue;
    const { text: clean, top } = cleanAssText(fields.slice(textIndex).join(','), header.legacy);
    if (!clean) continue;
    const style = field('style');
    raw.push({ startMs, endMs, text: clean, style, top: top ?? header.topStyles.has(style), order: order++ });
  }
  return finishEvents(raw);
}

/** SRT / WebVTT cue text: strips `<i>`-style tags, honours an ASS-style `{\an8}`. */
function cleanCueText(text: string): { text: string; top: boolean | null } {
  const { text: noAss, top } = cleanAssText(text.replace(/\r?\n/g, '\\N'));
  const clean = noAss
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ');
  return { text: clean.trim(), top };
}

/** `HH:MM:SS,mmm` (SRT) or `[HH:]MM:SS.mmm` (WebVTT) → ms. */
function parseCueClock(value: string): number | null {
  const m = /^(?:(\d+):)?(\d{1,2}):(\d{1,2})[.,](\d{1,3})$/.exec(value.trim());
  if (!m) return null;
  return ((Number(m[1] ?? 0) * 60 + Number(m[2])) * 60 + Number(m[3])) * 1000 + Number(m[4].padEnd(3, '0'));
}

/** Parses SRT and WebVTT: blocks separated by blank lines, each with a `-->` timing line. */
export function parseSrtOrVtt(text: string): SubtitleEvent[] {
  const raw: RawEvent[] = [];
  const blocks = text.replace(/^﻿/, '').split(/\r?\n\s*\r?\n/);
  blocks.forEach((block, order) => {
    const lines = block.split(/\r?\n/);
    const timing = lines.findIndex((l) => l.includes('-->'));
    if (timing < 0) return;
    const [from, toAndSettings] = lines[timing].split('-->');
    const to = toAndSettings.trim().split(/\s+/)[0];
    const startMs = parseCueClock(from);
    const endMs = parseCueClock(to);
    if (startMs === null || endMs === null || endMs <= startMs) return;
    const { text: clean, top } = cleanCueText(lines.slice(timing + 1).join('\n'));
    if (!clean) return;
    // WebVTT `line:0` … `line:30%` means near the top.
    const line = /\bline:(-?\d+)(%?)/.exec(toAndSettings);
    const vttTop = line ? (line[2] ? Number(line[1]) < 50 : Number(line[1]) >= 0) : false;
    raw.push({ startMs, endMs, text: clean, style: '', top: top ?? vttTop, order });
  });
  return finishEvents(raw);
}

/** Parses a standalone subtitle file by its extension. */
export function parseSubtitleFile(fileName: string, text: string): SubtitleEvent[] {
  return /\.(ass|ssa)$/i.test(fileName) ? parseAssFile(text) : parseSrtOrVtt(text);
}

// ── Tracks ────────────────────────────────────────────────────────────────────

/** `zh-Hans` → `zh-hans`; '' → `sub`. Unique within `taken`. */
export function makeTrackId(language: string, taken: Set<string>): string {
  const base = language.toLowerCase().replace(/[^a-z0-9-]+/g, '') || 'sub';
  let id = base;
  for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
  taken.add(id);
  return id;
}

/** Style names in a track, most used first, with how many lines use each. */
export function styleCounts(events: SubtitleEvent[]): { style: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const e of events) if (e.style) counts.set(e.style, (counts.get(e.style) ?? 0) + 1);
  return [...counts].map(([style, count]) => ({ style, count })).sort((a, b) => b.count - a.count);
}

/** Picks the track an overlay asked for with `?track=`: by id, then language, then language prefix. */
export function findTrack(tracks: SubtitleTrack[], wanted: string | null): SubtitleTrack | null {
  if (!tracks.length) return null;
  if (!wanted) return tracks[0];
  const w = wanted.toLowerCase();
  return (
    tracks.find((t) => t.id === w) ??
    tracks.find((t) => t.language.toLowerCase() === w) ??
    tracks.find((t) => t.language.toLowerCase().split('-')[0] === w.split('-')[0]) ??
    null
  );
}

/** Index of the last event starting at or before `ms`, or -1. */
function lastStartedIndex(events: SubtitleEvent[], ms: number): number {
  let lo = 0;
  let hi = events.length - 1;
  let last = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (events[mid].startMs <= ms) {
      last = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return last;
}

/**
 * The next video position after `ms` at which the lines on screen can change (a line starts
 * or ends), or null when nothing changes again. Lets the overlay sleep until exactly then.
 */
export function nextChangeMs(events: SubtitleEvent[], ms: number): number | null {
  const last = lastStartedIndex(events, ms);
  let next = last + 1 < events.length ? events[last + 1].startMs : Infinity;
  for (let i = last; i >= 0 && i > last - 50; i--) {
    if (events[i].endMs > ms) next = Math.min(next, events[i].endMs);
  }
  return Number.isFinite(next) ? next : null;
}

/** Lines on screen at `ms`. `events` must be sorted by start (they are, from every parser). */
export function activeEvents(events: SubtitleEvent[], ms: number, hidden?: ReadonlySet<string>): SubtitleEvent[] {
  const last = lastStartedIndex(events, ms);
  const active: SubtitleEvent[] = [];
  // Overlapping lines are rare and short; a bounded look-back is plenty.
  for (let i = last; i >= 0 && i > last - 50; i--) {
    const e = events[i];
    if (e.endMs > ms && !hidden?.has(e.style)) active.unshift(e);
  }
  return active;
}

// ── Validation (data read back from OBS) ──────────────────────────────────────

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function toEvents(value: unknown): SubtitleEvent[] {
  const events: SubtitleEvent[] = [];
  if (!Array.isArray(value)) return events;
  for (const e of value) {
    if (!isRecord(e) || typeof e.startMs !== 'number' || typeof e.endMs !== 'number' || typeof e.text !== 'string') {
      continue;
    }
    events.push({
      startMs: e.startMs,
      endMs: e.endMs,
      text: e.text,
      style: typeof e.style === 'string' ? e.style : '',
      top: e.top === true,
    });
  }
  return events.sort((a, b) => a.startMs - b.startMs);
}

/** Validates subtitles read back from OBS persistent data; anything malformed becomes null. */
export function toCueSubtitles(value: unknown): CueSubtitles | null {
  if (!isRecord(value) || !Array.isArray(value.tracks)) return null;
  const tracks: SubtitleTrack[] = [];
  for (const t of value.tracks) {
    if (!isRecord(t) || typeof t.id !== 'string' || !Array.isArray(t.events)) continue;
    tracks.push({
      id: t.id,
      language: typeof t.language === 'string' ? t.language : '',
      name: typeof t.name === 'string' ? t.name : '',
      events: toEvents(t.events),
    });
  }
  const songs: SongSubtitles[] | undefined = Array.isArray(value.songs)
    ? value.songs.flatMap((song) =>
        isRecord(song) && typeof song.path === 'string'
          ? [{ path: song.path, fileName: typeof song.fileName === 'string' ? song.fileName : '', events: toEvents(song.events) }]
          : [],
      )
    : undefined;
  // Playlist subtitles exist even with no songs loaded: they still hold the settings and the ignore list.
  if (!tracks.length && !songs) return null;
  const hiddenStyles: Record<string, string[]> = {};
  if (isRecord(value.hiddenStyles)) {
    for (const [id, styles] of Object.entries(value.hiddenStyles)) {
      if (Array.isArray(styles)) hiddenStyles[id] = styles.filter((s): s is string => typeof s === 'string');
    }
  }
  return {
    fileName: typeof value.fileName === 'string' ? value.fileName : '',
    offsetMs: typeof value.offsetMs === 'number' && Number.isFinite(value.offsetMs) ? value.offsetMs : 0,
    tracks,
    ...(songs ? { songs } : {}),
    ...(Array.isArray(value.ignored)
      ? { ignored: value.ignored.filter((p): p is string => typeof p === 'string') }
      : {}),
    hiddenStyles,
    ...(isRecord(value.style) ? { style: toSubtitleStyle(value.style) } : {}),
  };
}

// ── Playlist subtitles ────────────────────────────────────────────────────────

/** The one track playlist subtitles show as: `?track=songs`, and the key of their hidden styles. */
export const PLAYLIST_TRACK_ID = 'songs';

/** Playlist subtitles (one file per song) rather than a video's tracks. */
export function isPlaylistSubtitles(subtitles: CueSubtitles | null | undefined): boolean {
  return Array.isArray(subtitles?.songs);
}

/** How song paths are compared: slashes, Unicode form and case don't matter. */
export function songPathKey(path: string): string {
  return path.trim().replaceAll('\\', '/').normalize('NFC').toLowerCase();
}

/**
 * Lays each playlist song's subtitles onto the playlist's timeline, at the song's `startMs`.
 * A song's lines stop where the next song starts, so a crossfade never shows two songs' lines.
 * A song file used twice gets its lines both times.
 */
export function playlistSubtitleTrack(songs: SongSubtitles[], cues: ReadonlyArray<Cue>): SubtitleTrack {
  const byPath = new Map(songs.map((s) => [songPathKey(s.path), s]));
  const events: SubtitleEvent[] = [];
  cues.forEach((cue, i) => {
    const song = cue.file ? byPath.get(songPathKey(cue.file.path)) : undefined;
    if (!cue.file || !song) return;
    const songEnd = cue.startMs + cue.file.durationMs;
    const next = cues[i + 1];
    const endMs = next ? Math.min(songEnd, Math.max(cue.startMs, next.startMs)) : songEnd;
    for (const e of song.events) {
      const startMs = cue.startMs + e.startMs;
      if (startMs >= endMs) break;
      events.push({ ...e, startMs, endMs: Math.min(endMs, cue.startMs + e.endMs) });
    }
  });
  events.sort((a, b) => a.startMs - b.startMs);
  return { id: PLAYLIST_TRACK_ID, language: '', name: 'Song subtitles', events };
}

/** The tracks an overlay or the panel shows: a video's own, or the playlist songs' laid on the timeline. */
export function shownTracks(subtitles: CueSubtitles, cues: ReadonlyArray<Cue> | undefined): SubtitleTrack[] {
  return subtitles.songs ? [playlistSubtitleTrack(subtitles.songs, cues ?? [])] : subtitles.tracks;
}

export const DEFAULT_SUBTITLE_STYLE: SubtitleStyle = {
  position: 'bottom',
  look: 'outline',
  sizePx: 48,
  color: '#ffffff',
  fontWeight: 700,
  maxWidthPct: 88,
  marginPct: 7,
  lineHeight: 1.3,
  lineGapEm: 0.25,
  letterSpacingEm: 0,
  outlineWidth: 0.14,
  boxOpacity: 0.7,
};

type NumericStyleKey = {
  [K in keyof SubtitleStyle]: SubtitleStyle[K] extends number ? K : never;
}[keyof SubtitleStyle];

/** Slider range of each numeric style value; stored values are clamped to it. */
export const SUBTITLE_STYLE_RANGES: Record<NumericStyleKey, { min: number; max: number; step: number }> = {
  sizePx: { min: 12, max: 200, step: 1 },
  fontWeight: { min: 100, max: 900, step: 100 },
  maxWidthPct: { min: 20, max: 100, step: 1 },
  marginPct: { min: 0, max: 40, step: 0.5 },
  lineHeight: { min: 0.8, max: 2.5, step: 0.05 },
  lineGapEm: { min: 0, max: 2, step: 0.05 },
  letterSpacingEm: { min: -0.1, max: 0.5, step: 0.01 },
  outlineWidth: { min: 0, max: 0.4, step: 0.01 },
  boxOpacity: { min: 0, max: 1, step: 0.05 },
};

/** Fills in defaults and clamps every value; accepts anything read back from OBS. */
export function toSubtitleStyle(value: unknown): SubtitleStyle {
  const v = isRecord(value) ? value : {};
  const style: SubtitleStyle = {
    ...DEFAULT_SUBTITLE_STYLE,
    position: v.position === 'top' ? 'top' : 'bottom',
    look: v.look === 'box' ? 'box' : 'outline',
    color: typeof v.color === 'string' && /^#[0-9a-f]{6}$/i.test(v.color) ? v.color : DEFAULT_SUBTITLE_STYLE.color,
  };
  for (const key of Object.keys(SUBTITLE_STYLE_RANGES) as NumericStyleKey[]) {
    const n = v[key];
    const { min, max } = SUBTITLE_STYLE_RANGES[key];
    if (typeof n === 'number' && Number.isFinite(n)) style[key] = Math.min(max, Math.max(min, n));
  }
  return style;
}

/** Identifies a line on screen, as a React key and to tell when the lines shown change. */
export function subtitleEventKey(e: SubtitleEvent): string {
  return `${e.startMs}|${e.endMs}|${e.text}`;
}

/** Human label for a track: "English [JPN BD] · en". */
export function trackLabel(track: Pick<SubtitleTrack, 'name' | 'language'>): string {
  return [track.name, track.language].filter(Boolean).join(' · ') || 'Subtitles';
}
