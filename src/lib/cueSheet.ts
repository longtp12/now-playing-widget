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

/** `REM SCENE "Scene name"` inside a TRACK names the OBS scene to switch to when it starts. */
const SCENE_REM = /^REM\s+SCENE\s+(.+)$/i;

/** `REM BLANK` inside a TRACK marks it as a gap with no song (see `Cue.blank`). */
const BLANK_REM = /^REM\s+BLANK\b/i;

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
  scene?: string | null;
  blank?: boolean;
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
    artUrl: d.blank ? null : (d.artUrl ?? null),
    scene: d.scene ?? null,
    blank: d.blank ?? false,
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
    scene: string | null;
    blank: boolean;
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
        title: track.blank ? track.title : track.title || `Track ${track.number}`,
        artist: track.blank ? '' : track.performer || showPerformer,
        artUrl: track.artUrl,
        scene: track.scene,
        blank: track.blank,
      });
    }
    track = null;
  }

  lines.forEach((raw, i) => {
    const line = raw.trim();
    const lineNo = i + 1;
    // Our own extensions, written by `formatCueSheet`; other tools skip them like any REM.
    const artMatch = ARTWORK_REM.exec(line);
    if (artMatch && track && /^https?:\/\//i.test(unquote(artMatch[1]))) {
      track.artUrl = unquote(artMatch[1]);
      return;
    }
    const sceneMatch = SCENE_REM.exec(line);
    if (sceneMatch && track && unquote(sceneMatch[1])) {
      track.scene = unquote(sceneMatch[1]);
      return;
    }
    if (track && BLANK_REM.test(line)) {
      track.blank = true;
      return;
    }
    if (!line || IGNORED_CUE_COMMANDS.test(line)) return;

    const trackMatch = /^TRACK\s+(\d+)(\s+\S+)?$/i.exec(line);
    if (trackMatch) {
      closeTrack();
      track = { line: lineNo, number: trackMatch[1], title: '', performer: '', artUrl: null, scene: null, blank: false, index00: null, index01: null };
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

/**
 * Reads the text after a time (simple cue sheet line, or a video chapter name). Nothing,
 * or a leading `-` (`-`, `- MC talk`), makes a blank cue whose label is the rest.
 */
export function parseCueLabel(text: string): { artist: string; title: string; blank: boolean } {
  const trimmed = text.trim();
  const blank = /^(?:[-–—](?:\s+(.*))?)?$/.exec(trimmed);
  if (blank) return { artist: '', title: (blank[1] ?? '').trim(), blank: true };
  return { ...splitArtistTitle(trimmed), blank: false };
}

function parseSimpleLines(lines: string[]): ParsedCueSheet {
  const errors: CueParseError[] = [];
  const drafts: DraftCue[] = [];

  lines.forEach((raw, i) => {
    const line = raw.trim();
    const lineNo = i + 1;
    if (!line || line.startsWith('#')) return;

    const match = /^(\d+(?::\d{1,2}){1,2}(?:\.\d+)?)(?:\s+(.+))?$/.exec(line);
    const startMs = match ? parseCueTime(match[1]) : null;
    if (!match || startMs === null) {
      errors.push({ line: lineNo, text: line, reason: 'Expected "mm:ss Artist - Title", or "mm:ss -" for a blank' });
      return;
    }
    drafts.push({ line: lineNo, startMs, ...parseCueLabel(match[2] ?? '') });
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
 * artwork, scenes and blanks included (as `REM ARTWORK` / `REM SCENE` / `REM BLANK`). Times are rounded to
 * CUE frames (1/75 s).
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
    if (cue.blank) lines.push('    REM BLANK');
    if (cue.artist && !cue.blank) lines.push(`    PERFORMER ${cueField(cue.artist)}`);
    if (cue.artUrl && !cue.blank) lines.push(`    REM ARTWORK ${cueField(cue.artUrl)}`);
    if (cue.scene) lines.push(`    REM SCENE ${cueField(cue.scene)}`);
    lines.push(`    INDEX 01 ${time}`);
  });
  return `${lines.join('\n')}\n`;
}

/**
 * Finds a song's previous version when a cue sheet is re-uploaded, so per-song extras
 * (artwork, scene) carry over. `pick` reads the extra; the match is by title + artist,
 * failing that by track number when the title or the artist is unchanged (a typo fixed
 * in the other one).
 */
function previousValue<T>(prev: Cue[], pick: (cue: Cue) => T | null) {
  const byKey = new Map<string, T>();
  for (const c of prev) {
    const value = pick(c);
    if (value !== null && !c.blank) byKey.set(songKey(c.title, c.artist), value);
  }
  const byNumber = new Map(prev.map((c) => [c.trackNumber, c]));
  return (title: string, artist: string, trackNumber: number, blank = false): T | null => {
    // Blanks have no song to match by, only their place in the show.
    if (blank) {
      const same = byNumber.get(trackNumber);
      return same?.blank ? pick(same) : null;
    }
    const keyed = byKey.get(songKey(title, artist));
    if (keyed !== undefined) return keyed;
    const same = byNumber.get(trackNumber);
    const looksSame =
      same && (songKey(same.title, '') === songKey(title, '') || songKey('', same.artist) === songKey('', artist));
    return looksSame ? pick(same) : null;
  };
}

/** Carries artwork URLs over from the previous show when a cue sheet is re-uploaded. */
export function mergeArtwork(next: Cue[], prev: Cue[]): Cue[] {
  const artFor = previousValue(prev, (c) => c.artUrl);
  return next.map((cue) =>
    cue.artUrl || cue.blank ? cue : { ...cue, artUrl: artFor(cue.title, cue.artist, cue.trackNumber) },
  );
}

/**
 * Pre-fills scenes on freshly imported editor rows from the previous show. Done on the
 * rows rather than at save time, so the editor shows the carried-over scene and setting
 * a row to "No scene change" sticks.
 */
export function withPreviousScenes(rows: CueDraftRow[], prev: Cue[]): CueDraftRow[] {
  const sceneFor = previousValue(prev, (c) => c.scene);
  return rows.map((row, i) => (row.scene ? row : { ...row, scene: sceneFor(row.title, row.artist, i + 1, row.blank) }));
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

/** Song number (1-based, blanks not counted) of each cue, or null for a blank. */
export function songNumbers(cues: ReadonlyArray<{ blank: boolean }>): (number | null)[] {
  let n = 0;
  return cues.map((c) => (c.blank ? null : ++n));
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
  scene: string | null;
  /** A gap with no song; `title` is its optional label. */
  blank: boolean;
}

let nextDraftRowId = 0;

export function newDraftRow(fields: Partial<Omit<CueDraftRow, 'id'>> = {}): CueDraftRow {
  return {
    time: '',
    artist: '',
    title: '',
    album: '',
    artUrl: null,
    scene: null,
    blank: false,
    ...fields,
    id: `row-${++nextDraftRowId}`,
  };
}

export function cuesToDraftRows(cues: Cue[]): CueDraftRow[] {
  return cues.map((cue) =>
    newDraftRow({
      time: formatCueTimeExact(cue.startMs),
      artist: cue.artist,
      title: cue.title,
      album: cue.album,
      artUrl: cue.artUrl,
      scene: cue.scene,
      blank: cue.blank,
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
    if (!row.blank && !row.title.trim()) problems.set(row.id, 'Enter a title');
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
      artist: row.blank ? '' : row.artist.trim(),
      album: row.album,
      artUrl: row.blank ? null : row.artUrl,
      scene: row.scene,
      blank: row.blank,
    }));
  return { cues, problems };
}

/**
 * Moves row `from` to `to` in the cue sheet editor.
 *
 * - A row with no start time yet (just added) is being inserted: it moves on its own and
 *   every other row keeps its time.
 * - A row with a start time moves its song (artist, title, scene, blank) to another time slot:
 *   the times stay where they are and the songs shift between them. Saving sorts by time, so
 *   a row that carried its time along would just snap back. Rows without a time are left out
 *   of the shuffle and keep their (empty) time.
 */
export function moveCueRow(rows: CueDraftRow[], from: number, to: number): CueDraftRow[] {
  const moved = [...rows];
  const [row] = moved.splice(from, 1);
  moved.splice(to, 0, row);
  const timed = (r: CueDraftRow) => parseCueTime(r.time) !== null;
  if (!timed(row)) return moved;
  const slotTimes = rows.filter(timed).map((r) => r.time);
  let slot = 0;
  return moved.map((r) => (timed(r) ? { ...r, time: slotTimes[slot++] } : r));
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
    const blank = isRecord(raw) && raw.blank === true;
    if (!isRecord(raw) || typeof raw.startMs !== 'number' || (typeof raw.title !== 'string' && !blank)) continue;
    cues.push({
      trackNumber: cues.length + 1,
      startMs: raw.startMs,
      title: typeof raw.title === 'string' ? raw.title : '',
      artist: typeof raw.artist === 'string' ? raw.artist : '',
      album: typeof raw.album === 'string' ? raw.album : '',
      artUrl: typeof raw.artUrl === 'string' && raw.artUrl ? raw.artUrl : null,
      scene: typeof raw.scene === 'string' && raw.scene ? raw.scene : null,
      blank,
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

/**
 * Browser-source URL for one cue-mode overlay, with the OBS settings in the fragment.
 * `query` defaults to `mode=cue`, which the shared overlays need to pick their data source.
 */
export function buildOverlayUrl(origin: string, path: string, conn: ObsConnection, query = 'mode=cue'): string {
  const fragment = new URLSearchParams();
  if (conn.port !== DEFAULT_OBS_PORT) fragment.set('obsPort', String(conn.port));
  if (conn.password) fragment.set('obsPassword', conn.password);
  const hash = fragment.toString();
  return `${origin}${path}${query ? `?${query}` : ''}${hash ? `#${hash}` : ''}`;
}
