/**
 * Hotone Ampero II Stage over USB MIDI (SysEx). Ported from jpfaria/hotone-ampero-2 (MIT),
 * which captured the Ampero II editor's traffic on firmware V1.7.0.
 *
 * Frame: F0 21 25 4D 50 00 00 CK CMD LEN(2×7-bit LE) OFF(2×7-bit LE) NIBBLES… F7
 *   CK      sum of every byte from LEN's high byte up to F7, mod 128 (the pedal doesn't check it)
 *   CMD     0x11 query (computer → pedal), 0x12 data (both ways)
 *   LEN     decoded payload length; OFF the decoded offset of this chunk (long replies are chunked)
 *   NIBBLES each payload byte b as two bytes, b >> 4 then b & 0x0F
 * Payload: [type 2B][op][target][len32 LE] + an LZO1X stream. A short message's stream is one
 * literal run: [count + 17] body [11 00 00].
 *
 * Only reads and the patch/scene switches live here. Model and Global Settings writes are
 * what made the pedal stop answering SysEx until it was switched off and on, so they're left out.
 */
import type { AmperoChange, AmperoTone } from '../types/ampero';

export const PATCH_COUNT = 300;
export const SCENE_COUNT = 5;
const PATCHES_PER_BANK = 5;
const PATCH_NAME_FIELD = 17;
const PATCH_NAMES_AT = 600;
const PATCH_IMAGE_NAME_AT = 34;
const PATCH_IMAGE_SCENE_NAMES_AT = 6655;
const SCENE_NAME_FIELD = 8;
const MAX_MARKS = 32;
const MAX_MARK_MS = 60 * 60_000;

const HEADER = [0x21, 0x25, 0x4d, 0x50, 0x00, 0x00];
const CMD_QUERY = 0x11;
export const CMD_DATA = 0x12;
const TRAILER = [0x11, 0x00, 0x00];

/** First 4 payload bytes of each message kind. */
export const KIND = {
  scene: [0x01, 0x00, 0x00, 0x03],
  loadPatch: [0x00, 0x00, 0x09, 0x00],
  patchNames: [0x00, 0x00, 0x08, 0x01],
  patchDump: [0x00, 0x00, 0x00, 0x01],
} as const;

/** "A28-4" for 138. */
export function patchLabel(index: number): string {
  return `A${Math.floor(index / PATCHES_PER_BANK) + 1}-${(index % PATCHES_PER_BANK) + 1}`;
}

export function sceneLabel(scene: number): string {
  return `Scene ${scene + 1}`;
}

function u14(v: number): number[] {
  return [v & 0x7f, (v >> 7) & 0x7f];
}

function u32(v: number): number[] {
  return [v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, (v >>> 24) & 0xff];
}

export function buildFrame(cmd: number, payload: ArrayLike<number>, offset = 0, total = payload.length): Uint8Array {
  const frame = [0xf0, ...HEADER, 0, cmd, ...u14(total), ...u14(offset)];
  for (let i = 0; i < payload.length; i++) frame.push(payload[i] >> 4, payload[i] & 0x0f);
  let sum = 0;
  for (let i = 10; i < frame.length; i++) sum += frame[i];
  frame[7] = sum & 0x7f;
  frame.push(0xf7);
  return Uint8Array.from(frame);
}

export interface Frame {
  cmd: number;
  /** Decoded length of the whole payload (all chunks). */
  length: number;
  /** Where this chunk goes in the payload. */
  offset: number;
  payload: Uint8Array;
}

/** Null for anything that isn't an Ampero frame (other SysEx, the editor's hello frames). */
export function parseFrame(data: Uint8Array): Frame | null {
  if (data.length < 14 || data[0] !== 0xf0 || data[data.length - 1] !== 0xf7) return null;
  for (let i = 0; i < HEADER.length; i++) if (data[i + 1] !== HEADER[i]) return null;
  const nibbles = data.length - 14;
  if (nibbles % 2) return null;
  const payload = new Uint8Array(nibbles / 2);
  for (let i = 0; i < payload.length; i++) payload[i] = ((data[13 + 2 * i] & 0x0f) << 4) | (data[14 + 2 * i] & 0x0f);
  return { cmd: data[8], length: data[9] | (data[10] << 7), offset: data[11] | (data[12] << 7), payload };
}

/** A short 0x12 message: the body as one literal run. */
function dataMessage(kind: readonly number[], body: number[]): Uint8Array {
  const total = kind.length + 4 + 1 + body.length + TRAILER.length;
  return buildFrame(CMD_DATA, [...kind, ...u32(total - 8), total + 5, ...body, ...TRAILER]);
}

/** A query with no body. */
function query(kind: readonly number[]): Uint8Array {
  return buildFrame(CMD_QUERY, [...kind, 0, 0, 0, 0]);
}

export const msgLoadPatch = (index: number) => dataMessage(KIND.loadPatch, u32(index));
export const msgScene = (scene: number) => dataMessage(KIND.scene, [scene]);
export const msgQueryScene = () => query(KIND.scene);
/** Global Settings page 9: the current patch. */
export const msgQueryPatch = () => query(KIND.loadPatch);
export const msgQueryPatchNames = () => query(KIND.patchNames);

export function hasKind(payload: Uint8Array, kind: readonly number[]): boolean {
  return kind.every((b, i) => payload[i] === b);
}

/**
 * LZO1X decompression (the format of minilzo's lzo1x_decompress_safe). The stream doesn't
 * say how long its output is, so the output grows as it goes.
 */
export function lzo1xDecompress(src: Uint8Array, maxOut = 1 << 20): Uint8Array {
  const out: number[] = [];
  let ip = 0;
  const byte = () => {
    if (ip >= src.length) throw new Error('LZO stream ended early');
    return src[ip++];
  };
  const literals = (n: number) => {
    for (let i = 0; i < n; i++) out.push(byte());
  };
  const copyMatch = (distance: number, n: number) => {
    let from = out.length - distance;
    if (from < 0) throw new Error('LZO match points before the start');
    for (let i = 0; i < n; i++) out.push(out[from++]);
  };
  const longLength = (base: number) => {
    let t = 0;
    while (src[ip] === 0) {
      t += 255;
      ip++;
      if (ip >= src.length) throw new Error('LZO stream ended early');
    }
    return t + base + byte();
  };

  type State = 'literal' | 'afterLiteral' | 'match';
  let state: State = 'literal';
  let t = 0;
  if (src[0] > 17) {
    // The stream opens with a literal run of src[0] - 17 bytes.
    t = byte() - 17;
    literals(t);
    if (t < 4) {
      t = byte();
      state = 'match';
    } else {
      state = 'afterLiteral';
    }
  }

  for (;;) {
    if (out.length > maxOut) throw new Error('LZO output too large');
    if (state === 'literal') {
      t = byte();
      if (t >= 16) {
        state = 'match';
        continue;
      }
      if (t === 0) t = longLength(15);
      literals(t + 3);
      state = 'afterLiteral';
      continue;
    }
    if (state === 'afterLiteral') {
      t = byte();
      if (t >= 16) {
        state = 'match';
        continue;
      }
      // A 3-byte match right after a literal run, 2049–3072 back.
      copyMatch(1 + 0x0800 + (t >> 2) + (byte() << 2), 3);
    } else if (state === 'match') {
      if (t >= 64) {
        copyMatch(1 + ((t >> 2) & 7) + (byte() << 3), (t >> 5) + 1);
      } else if (t >= 32) {
        let len = t & 31;
        if (len === 0) len = longLength(31);
        const lo = byte();
        const hi = byte();
        copyMatch(1 + ((lo | (hi << 8)) >> 2), len + 2);
      } else if (t >= 16) {
        let distance = (t & 8) << 11;
        let len = t & 7;
        if (len === 0) len = longLength(7);
        const lo = byte();
        const hi = byte();
        distance += (lo | (hi << 8)) >> 2;
        if (distance === 0) return Uint8Array.from(out); // end of stream
        copyMatch(distance + 0x4000, len + 2);
      } else {
        // A 2-byte match right after a match's trailing literals.
        copyMatch(1 + (t >> 2) + (byte() << 2), 2);
      }
    }
    // Every match carries 0–3 trailing literals in the low bits of its second-to-last byte.
    t = src[ip - 2] & 3;
    if (t === 0) {
      state = 'literal';
      continue;
    }
    literals(t);
    t = byte();
    state = 'match';
  }
}

/** The body of a 0x12 reply: everything after [kind][len32], decompressed. */
export function replyBody(payload: Uint8Array): Uint8Array {
  return lzo1xDecompress(payload.subarray(8));
}

function cString(raw: Uint8Array, at: number, field: number): string {
  let s = '';
  for (let i = at; i < at + field && i < raw.length && raw[i] !== 0; i++) s += String.fromCharCode(raw[i]);
  return s.trim();
}

/** The 300 patch names from the patch-list reply. */
export function parsePatchNames(body: Uint8Array): string[] {
  const end = PATCH_NAMES_AT + PATCH_COUNT * PATCH_NAME_FIELD;
  if (body.length < end) {
    throw new Error(`The patch list came back as ${body.length} bytes, not ${end}: the pedal's firmware may differ.`);
  }
  return Array.from({ length: PATCH_COUNT }, (_, i) => cString(body, PATCH_NAMES_AT + i * PATCH_NAME_FIELD, PATCH_NAME_FIELD));
}

export interface PatchImageInfo {
  index: number;
  name: string;
  sceneNames: string[];
}

/** Index, name and scene names from a patch image (what the pedal sends after a footswitch patch change). */
export function parsePatchImage(body: Uint8Array): PatchImageInfo | null {
  if (body.length < PATCH_IMAGE_SCENE_NAMES_AT + SCENE_COUNT * SCENE_NAME_FIELD) return null;
  const index = readU32(body);
  if (index >= PATCH_COUNT) return null;
  return {
    index,
    name: cString(body, PATCH_IMAGE_NAME_AT, PATCH_NAME_FIELD),
    sceneNames: Array.from({ length: SCENE_COUNT }, (_, i) =>
      cString(body, PATCH_IMAGE_SCENE_NAMES_AT + i * SCENE_NAME_FIELD, SCENE_NAME_FIELD),
    ),
  };
}

export function readU32(body: Uint8Array): number {
  return (body[0] | (body[1] << 8) | (body[2] << 16) | (body[3] << 24)) >>> 0;
}

// ── Stored tones ─────────────────────────────────────────────────────────────

function toIndex(value: unknown, count: number): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < count ? value : undefined;
}

/** Validates a stored tone; undefined when it sets nothing. */
export function toAmperoTone(value: unknown, withMarks = true): AmperoTone | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const v = value as Record<string, unknown>;
  const patch = toIndex(v.patch, PATCH_COUNT);
  const scene = toIndex(v.scene, SCENE_COUNT);
  const marks: AmperoChange[] = [];
  if (withMarks && Array.isArray(v.marks)) {
    for (const raw of v.marks) {
      if (marks.length >= MAX_MARKS || typeof raw !== 'object' || raw === null) continue;
      const m = raw as Record<string, unknown>;
      const markPatch = toIndex(m.patch, PATCH_COUNT);
      const markScene = toIndex(m.scene, SCENE_COUNT);
      // A change has to change something.
      if (markPatch === undefined && markScene === undefined) continue;
      if (typeof m.atMs !== 'number' || !Number.isFinite(m.atMs)) continue;
      const atMs = Math.round(Math.min(Math.max(m.atMs, 0), MAX_MARK_MS));
      if (marks.some((x) => x.atMs === atMs)) continue;
      marks.push({
        atMs,
        ...(markPatch !== undefined ? { patch: markPatch } : {}),
        ...(markScene !== undefined ? { scene: markScene } : {}),
      });
    }
    marks.sort((a, b) => a.atMs - b.atMs);
  }
  if (patch === undefined && scene === undefined && marks.length === 0) return undefined;
  return {
    ...(patch !== undefined ? { patch } : {}),
    ...(scene !== undefined ? { scene } : {}),
    ...(marks.length ? { marks } : {}),
  };
}

/**
 * Where the tone should be: a key that changes at every song start and scene mark, plus what
 * to send on entering it. A song with no tone has no step, so the pedal is left alone.
 */
export interface AmperoStep {
  key: string;
  patch?: number;
  scene?: number;
}

/**
 * The patch and scene a tone has `intoMs` into its song, after the changes up to then. A
 * patch change without a scene clears the scene: the patch opens on its own.
 */
export function toneAt(tone: AmperoTone, intoMs: number): { patch?: number; scene?: number; change: number } {
  let patch = tone.patch;
  let scene = tone.scene;
  let change = -1;
  tone.marks?.forEach((m, i) => {
    if (m.atMs > intoMs) return;
    change = i;
    if (m.patch !== undefined) {
      patch = m.patch;
      scene = m.scene;
    } else if (m.scene !== undefined) {
      scene = m.scene;
    }
  });
  return { patch, scene, change };
}

/**
 * The step at `cursorMs` in a show. `cues` are sorted by start time; `songIndex` is the cue
 * playing (-1: none). Changes count from the song's start.
 */
export function amperoStepAt(
  cues: ReadonlyArray<{ startMs: number; ampero?: AmperoTone }>,
  songIndex: number,
  cursorMs: number,
): AmperoStep | null {
  const cue = cues[songIndex];
  const tone = cue?.ampero;
  if (!cue || !tone) return null;
  // A change at 0 replaces the start patch or scene.
  const { patch, scene, change } = toneAt(tone, cursorMs - cue.startMs);
  return { key: `${songIndex}:${change}`, patch, scene };
}

/** When the step after `cursorMs` starts (the next mark or the next song), or null. */
export function nextAmperoStepMs(
  cues: ReadonlyArray<{ startMs: number; ampero?: AmperoTone }>,
  songIndex: number,
  cursorMs: number,
): number | null {
  const cue = cues[songIndex];
  const into = cursorMs - (cue?.startMs ?? 0);
  const mark = cue?.ampero?.marks?.find((m) => m.atMs > into);
  if (cue && mark) return cue.startMs + mark.atMs;
  return cues[songIndex + 1]?.startMs ?? null;
}

/** "A12-3 · S2" or "S3" or "A14-1": what a change does, for flags and lists. */
export function describeChange(change: AmperoChange): string {
  const parts: string[] = [];
  if (change.patch !== undefined) parts.push(patchLabel(change.patch));
  if (change.scene !== undefined) parts.push(`S${change.scene + 1}`);
  return parts.join(' ');
}

/** "A12-3 · S2 · 2 changes", for buttons and lists. */
export function describeTone(tone: AmperoTone | undefined, names?: ReadonlyArray<string> | null): string {
  if (!tone) return '';
  const parts: string[] = [];
  if (tone.patch !== undefined) {
    const name = names?.[tone.patch];
    parts.push(name ? `${patchLabel(tone.patch)} ${name}` : patchLabel(tone.patch));
  }
  if (tone.scene !== undefined) parts.push(`S${tone.scene + 1}`);
  if (tone.marks?.length) parts.push(`${tone.marks.length} change${tone.marks.length === 1 ? '' : 's'}`);
  return parts.join(' · ');
}

/**
 * A change edited to set neither patch nor scene would be dropped on save: give it a scene
 * instead (the one it had, else the first).
 */
export function keepChangeValid<T extends { patch?: number; scene?: number }>(next: T, fallbackScene: number): T {
  return next.patch === undefined && next.scene === undefined ? { ...next, scene: fallbackScene } : next;
}
