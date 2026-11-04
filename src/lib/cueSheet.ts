import type { Cue, CueShow } from '../types/cue';
import type { SetlistSong } from '../types/upnext';
import { songKey } from './rediscoverIO';

export interface CueParseError {
  /** 1-based line number in the uploaded file. */
  line: number;
  text: string;
  reason: string;
}

export interface ParsedCueSheet {
  /** Show title from a standard cue sheet's top-level TITLE, or '' for the simple format. */
  name: string;
  cues: Cue[];
  errors: CueParseError[];
}

/** CUE sheet INDEX times are mm:ss:ff with 75 frames per second. */
const CUE_FRAMES_PER_SECOND = 75;

/** Lines a standard cue sheet may contain that carry nothing the overlays use. */
const IGNORED_CUE_COMMANDS = /^(REM|FILE|FLAGS|ISRC|SONGWRITER|PREGAP|POSTGAP|CATALOG|CDTEXTFILE)\b/i;

/** `REM ARTWORK "https://…"` inside a TRACK carries that song's artwork URL. */
const ARTWORK_REM = /^REM\s+ARTWORK\s+(.+)$/i;

function unquote(value: string): string {
  const trimmed = value.trim();
  return trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')
    ? trimmed.slice(1, -1)
    : trimmed;
}

interface DraftCue {
  line: number;
  startMs: number;
  title: string;
  artist: string;
  artUrl?: string | null;
}

/** Sorts by start time, drops (and reports) cues that share a start time, and numbers from 1. */
function finalize(drafts: DraftCue[], album: string, errors: CueParseError[], lines: string[]): Cue[] {
  const sorted = [...drafts].sort((a, b) => a.startMs - b.startMs || a.line - b.line);
  const kept: DraftCue[] = [];
  for (const draft of sorted) {
    const prev = kept.at(-1);
    if (prev && prev.startMs === draft.startMs) {
      errors.push({
        line: draft.line,
        text: lines[draft.line - 1].trim(),
        reason: `Starts at the same time as line ${prev.line}`,
      });
      continue;
    }
    kept.push(draft);
  }
  errors.sort((a, b) => a.line - b.line);
  return kept.map((d, i) => ({
    trackNumber: i + 1,
    startMs: d.startMs,
    title: d.title,
    artist: d.artist,
    album,
    artUrl: d.artUrl ?? null,
  }));
}

function parseStandardCue(lines: string[]): ParsedCueSheet {
  const errors: CueParseError[] = [];
  const drafts: DraftCue[] = [];
  let showTitle = '';
  let showPerformer = '';
  // The TRACK being read: its own line plus whatever fields have appeared so far.
  let track: {
    line: number;
    number: string;
    title: string;
    performer: string;
    artUrl: string | null;
    index00: number | null;
    index01: number | null;
  } | null = null;

  function closeTrack() {
    if (!track) return;
    const startMs = track.index01 ?? track.index00;
    if (startMs === null) {
      errors.push({ line: track.line, text: lines[track.line - 1].trim(), reason: 'Track has no INDEX time' });
    } else {
      drafts.push({
        line: track.line,
        startMs,
        title: track.title || `Track ${track.number}`,
        artist: track.performer || showPerformer,
        artUrl: track.artUrl,
      });
    }
    track = null;
  }

  lines.forEach((raw, i) => {
    const line = raw.trim();
    const lineNo = i + 1;
    // Our own extension, written by `formatCueSheet`; other tools skip it like any REM.
    const artMatch = ARTWORK_REM.exec(line);
    if (artMatch && track && /^https?:\/\//i.test(unquote(artMatch[1]))) {
      track.artUrl = unquote(artMatch[1]);
      return;
    }
    if (!line || IGNORED_CUE_COMMANDS.test(line)) return;

    const trackMatch = /^TRACK\s+(\d+)(\s+\S+)?$/i.exec(line);
    if (trackMatch) {
      closeTrack();
      track = { line: lineNo, number: trackMatch[1], title: '', performer: '', artUrl: null, index00: null, index01: null };
      return;
    }

    const fieldMatch = /^(TITLE|PERFORMER)\s+(.+)$/i.exec(line);
    if (fieldMatch) {
      const value = unquote(fieldMatch[2]);
      const isTitle = fieldMatch[1].toUpperCase() === 'TITLE';
      if (track) {
        if (isTitle) track.title = value;
        else track.performer = value;
      } else if (isTitle) {
        showTitle = value;
      } else {
        showPerformer = value;
      }
      return;
    }

    const indexMatch = /^INDEX\s+(\d+)\s+(\d+):(\d{1,2}):(\d{1,2})$/i.exec(line);
    if (indexMatch && track) {
      const [, num, mm, ss, ff] = indexMatch;
      if (Number(ss) >= 60 || Number(ff) >= CUE_FRAMES_PER_SECOND) {
        errors.push({ line: lineNo, text: line, reason: 'Seconds must be under 60 and frames under 75' });
        return;
      }
      const ms = Math.round((Number(mm) * 60 + Number(ss)) * 1000 + (Number(ff) * 1000) / CUE_FRAMES_PER_SECOND);
      if (Number(num) === 1) track.index01 = ms;
      else if (Number(num) === 0) track.index00 = ms;
      return;
    }

    errors.push({
      line: lineNo,
      text: line,
      reason: indexMatch ? 'INDEX before any TRACK' : 'Not a recognised cue sheet line',
    });
  });
  closeTrack();

  return { name: showTitle, cues: finalize(drafts, showTitle, errors, lines), errors };
}

/** `[h:]mm:ss[.fff]` → ms, or null when it isn't a valid time. */
export function parseCueTime(value: string): number | null {
  const trimmed = value.trim();
  if (!/^\d+(?::\d{1,2}){1,2}(?:\.\d+)?$/.test(trimmed)) return null;
  const parts = trimmed.split(':');
  if (parts.length < 2 || parts.length > 3) return null;
  const seconds = Number(parts.at(-1));
  const minutes = Number(parts.at(-2));
  const hours = parts.length === 3 ? Number(parts[0]) : 0;
  if (![seconds, minutes, hours].every(Number.isFinite) || seconds >= 60) return null;
  if (parts.length === 3 && minutes >= 60) return null;
  return Math.round(((hours * 60 + minutes) * 60 + seconds) * 1000);
}

/**
 * Splits "Artist - Title" on the first spaced dash, so titles like "Love - Live" keep
 * their own dash. Text with no spaced dash is all title.
 */
export function splitArtistTitle(text: string): { artist: string; title: string } {
  const sep = /\s[-–—]\s/.exec(text);
  return sep
    ? { artist: text.slice(0, sep.index).trim(), title: text.slice(sep.index + sep[0].length).trim() }
    : { artist: '', title: text.trim() };
}

function parseSimpleLines(lines: string[]): ParsedCueSheet {
  const errors: CueParseError[] = [];
  const drafts: DraftCue[] = [];

  lines.forEach((raw, i) => {
    const line = raw.trim();
    const lineNo = i + 1;
    if (!line || line.startsWith('#')) return;

    const match = /^(\d+(?::\d{1,2}){1,2}(?:\.\d+)?)\s+(.+)$/.exec(line);
    const startMs = match ? parseCueTime(match[1]) : null;
    if (!match || startMs === null) {
      errors.push({ line: lineNo, text: line, reason: 'Expected "mm:ss Artist - Title"' });
      return;
    }
    drafts.push({ line: lineNo, startMs, ...splitArtistTitle(match[2]) });
  });

  return { name: '', cues: finalize(drafts, '', errors, lines), errors };
}

/**
 * Parses an uploaded cue sheet. A standard CUE file (TRACK / TITLE / PERFORMER /
 * INDEX mm:ss:ff) is detected by its TRACK lines; anything else is read as one
 * `mm:ss Artist - Title` per line. Bad lines are reported, not fatal.
 */
export function parseCueSheet(text: string): ParsedCueSheet {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/);
  return lines.some((l) => /^\s*TRACK\s+\d+/i.test(l)) ? parseStandardCue(lines) : parseSimpleLines(lines);
}

/** A cue sheet text field: quoted, on one line. */
function cueField(value: string): string {
  return `"${value.replace(/\s+/g, ' ').trim()}"`;
}

/**
 * Writes cues as a standard cue sheet that `parseCueSheet` reads back unchanged,
 * artwork included (as `REM ARTWORK`). Times are rounded to CUE frames (1/75 s).
 */
export function formatCueSheet(name: string, cues: Cue[]): string {
  const lines = ['REM Cue sheet exported from the Now Playing widget (cue mode)'];
  if (name.trim()) lines.push(`TITLE ${cueField(name)}`);
  cues.forEach((cue, i) => {
    const frames = Math.round((cue.startMs * CUE_FRAMES_PER_SECOND) / 1000);
    const ff = frames % CUE_FRAMES_PER_SECOND;
    const totalSeconds = Math.floor(frames / CUE_FRAMES_PER_SECOND);
    const time = [Math.floor(totalSeconds / 60), totalSeconds % 60, ff].map((n) => String(n).padStart(2, '0')).join(':');
    lines.push(`  TRACK ${String(i + 1).padStart(2, '0')} AUDIO`);
    lines.push(`    TITLE ${cueField(cue.title)}`);
    if (cue.artist) lines.push(`    PERFORMER ${cueField(cue.artist)}`);
    if (cue.artUrl) lines.push(`    REM ARTWORK ${cueField(cue.artUrl)}`);
    lines.push(`    INDEX 01 ${time}`);
  });
  return `${lines.join('\n')}\n`;
}

/**
 * Carries artwork URLs over from the previous show when a cue sheet is re-uploaded.
 * Matches by title + artist; failing that, by track number when the title or the
 * artist is unchanged (a typo fixed in the other one).
 */
export function mergeArtwork(next: Cue[], prev: Cue[]): Cue[] {
  const byKey = new Map(prev.map((c) => [songKey(c.title, c.artist), c.artUrl]));
  const byNumber = new Map(prev.map((c) => [c.trackNumber, c]));
  return next.map((cue) => {
    if (cue.artUrl) return cue;
    const keyed = byKey.get(songKey(cue.title, cue.artist));
    if (keyed) return { ...cue, artUrl: keyed };
    const same = byNumber.get(cue.trackNumber);
    const looksSame =
      same && (songKey(same.title, '') === songKey(cue.title, '') || songKey('', same.artist) === songKey('', cue.artist));
    return looksSame && same.artUrl ? { ...cue, artUrl: same.artUrl } : cue;
  });
}

/** Lets the existing Up Next card and QueueStrip render cues unchanged. */
export function cueToSetlistSong(cue: Cue): SetlistSong {
  return {
    id: `cue-${cue.trackNumber}`,
    title: cue.title,
    artist: cue.artist,
    album: cue.album,
    artUrl: cue.artUrl,
    isSecret: false,
  };
}

/** Index of the cue playing at `cursorMs`, or -1 before the first cue starts. */
export function currentCueIndex(cues: Cue[], cursorMs: number): number {
  let index = -1;
  for (let i = 0; i < cues.length && cues[i].startMs <= cursorMs; i++) index = i;
  return index;
}

/** `m:ss`, or `h:mm:ss` from an hour up. */
export function formatCueTime(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

/** Like `formatCueTime`, plus `.fff` when there are milliseconds, so editing never rounds a time. */
export function formatCueTimeExact(ms: number): string {
  const rest = Math.max(0, Math.round(ms)) % 1000;
  return rest ? `${formatCueTime(ms)}.${String(rest).padStart(3, '0')}` : formatCueTime(ms);
}

// ── Cue sheet editor rows ────────────────────────────────────────────────────

/** One editable row; `time` is the text as typed. */
export interface CueDraftRow {
  id: string;
  time: string;
  artist: string;
  title: string;
  album: string;
  artUrl: string | null;
}

let nextDraftRowId = 0;

export function newDraftRow(fields: Partial<Omit<CueDraftRow, 'id'>> = {}): CueDraftRow {
  return { time: '', artist: '', title: '', album: '', artUrl: null, ...fields, id: `row-${++nextDraftRowId}` };
}

export function cuesToDraftRows(cues: Cue[]): CueDraftRow[] {
  return cues.map((cue) =>
    newDraftRow({
      time: formatCueTimeExact(cue.startMs),
      artist: cue.artist,
      title: cue.title,
      album: cue.album,
      artUrl: cue.artUrl,
    }),
  );
}

/**
 * Turns editor rows into cues sorted by start time and numbered from 1. Rows that
 * can't be saved are listed in `problems` (row id → reason).
 */
export function draftRowsToCues(rows: CueDraftRow[]): { cues: Cue[]; problems: Map<string, string> } {
  const problems = new Map<string, string>();
  const firstAt = new Map<number, number>();
  const timed: { row: CueDraftRow; startMs: number }[] = [];
  rows.forEach((row, i) => {
    const startMs = parseCueTime(row.time);
    if (startMs === null) {
      problems.set(row.id, row.time.trim() ? 'Time must look like 3:12, 1:02:45 or 3:12.500' : 'Enter a start time');
      return;
    }
    if (!row.title.trim()) problems.set(row.id, 'Enter a title');
    const first = firstAt.get(startMs);
    if (first !== undefined) {
      problems.set(row.id, `Starts at the same time as row ${first + 1}`);
      return;
    }
    firstAt.set(startMs, i);
    timed.push({ row, startMs });
  });
  const cues = timed
    .sort((a, b) => a.startMs - b.startMs)
    .map(({ row, startMs }, i) => ({
      trackNumber: i + 1,
      startMs,
      title: row.title.trim(),
      artist: row.artist.trim(),
      album: row.album,
      artUrl: row.artUrl,
    }));
  return { cues, problems };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Validates a show read back from OBS persistent data. Anything malformed becomes
 * null rather than crashing an overlay mid-stream.
 */
export function toCueShow(value: unknown): CueShow | null {
  if (!isRecord(value) || !Array.isArray(value.cues)) return null;
  const cues: Cue[] = [];
  for (const raw of value.cues) {
    if (!isRecord(raw) || typeof raw.startMs !== 'number' || typeof raw.title !== 'string') continue;
    cues.push({
      trackNumber: cues.length + 1,
      startMs: raw.startMs,
      title: raw.title,
      artist: typeof raw.artist === 'string' ? raw.artist : '',
      album: typeof raw.album === 'string' ? raw.album : '',
      artUrl: typeof raw.artUrl === 'string' && raw.artUrl ? raw.artUrl : null,
    });
  }
  return {
    name: typeof value.name === 'string' ? value.name : '',
    sourceName: typeof value.sourceName === 'string' ? value.sourceName : '',
    cues,
  };
}

// ── OBS connection settings in the URL fragment ──────────────────────────────

export const DEFAULT_OBS_PORT = 4455;

export interface ObsConnection {
  port: number;
  password: string;
}

/**
 * Reads `#obsPort=…&obsPassword=…`. The fragment is never sent to the server, so the
 * OBS password stays out of the hosting provider's request logs.
 */
export function readObsConnection(hash: string = window.location.hash): ObsConnection {
  const params = new URLSearchParams(hash.replace(/^#/, ''));
  const port = Number(params.get('obsPort'));
  return {
    port: Number.isInteger(port) && port > 0 && port < 65536 ? port : DEFAULT_OBS_PORT,
    password: params.get('obsPassword') ?? '',
  };
}

export const CUE_OVERLAYS = [
  { label: 'Now Playing', path: '/' },
  { label: 'Up Next', path: '/up-next' },
  { label: 'Queue Strip', path: '/queue-strip' },
] as const;

/** Browser-source URL for one cue-mode overlay, with the OBS settings in the fragment. */
export function buildOverlayUrl(origin: string, path: string, conn: ObsConnection): string {
  const fragment = new URLSearchParams();
  if (conn.port !== DEFAULT_OBS_PORT) fragment.set('obsPort', String(conn.port));
  if (conn.password) fragment.set('obsPassword', conn.password);
  const hash = fragment.toString();
  return `${origin}${path}?mode=cue${hash ? `#${hash}` : ''}`;
}
