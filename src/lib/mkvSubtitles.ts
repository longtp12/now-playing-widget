/**
 * Pulls the text subtitle tracks out of a Matroska (.mkv / .webm) file without decoding
 * or uploading it. Only the bytes it needs are read through `read(offset, length)`, so it
 * works on a browser `File` (via `File.slice`) and on a Node file handle alike.
 *
 * Two ways in:
 * - **Cues fast path.** mkvmerge indexes every subtitle block in the Cues element, so the
 *   blocks can be read one by one with a few thousand small reads (a second or two even
 *   for a 15 GB Blu-ray remux).
 * - **Full scan.** When the index is missing or incomplete, every cluster is walked in
 *   large chunks. Video and audio payloads are skipped by offset, but the whole file still
 *   has to be read once.
 */

export type ReadBytes = (offset: number, length: number) => Promise<Uint8Array>;

export type MkvSubtitleKind = 'ass' | 'ssa' | 'srt' | 'vtt';

/** One block of a text subtitle track: its time and the raw (decompressed) payload. */
export interface MkvSubtitleBlock {
  startMs: number;
  /** null when the block carried no duration (only possible for SimpleBlocks). */
  durationMs: number | null;
  payload: string;
}

export interface MkvTextTrack {
  number: number;
  kind: MkvSubtitleKind;
  codecId: string;
  /** ISO 639-2 or BCP 47 code, e.g. `eng` or `zh-Hans`. */
  language: string;
  name: string;
  /** For ASS/SSA: the script header with [Script Info] and the styles. */
  codecPrivate: string;
  blocks: MkvSubtitleBlock[];
}

/** A subtitle track we can't turn into text, e.g. Blu-ray PGS images. */
export interface MkvImageTrack {
  number: number;
  codecId: string;
  language: string;
  name: string;
}

export interface MkvSubtitleResult {
  textTracks: MkvTextTrack[];
  imageTracks: MkvImageTrack[];
  /** Which path produced the blocks. */
  method: 'cues' | 'scan' | 'none';
}

export interface ExtractOptions {
  /** Called with the fraction of the work done, 0..1. */
  onProgress?: (fraction: number) => void;
  signal?: AbortSignal;
  /** Skip the Cues fast path (for testing the full scan). */
  forceScan?: boolean;
}

export class NotMatroskaError extends Error {
  constructor() {
    super("This file isn't a Matroska video (.mkv / .webm), so its subtitles can't be read here.");
    this.name = 'NotMatroskaError';
  }
}

// ── Element IDs ───────────────────────────────────────────────────────────────

const ID = {
  EBML: 0x1a45dfa3,
  Segment: 0x18538067,
  SeekHead: 0x114d9b74,
  Seek: 0x4dbb,
  SeekID: 0x53ab,
  SeekPosition: 0x53ac,
  Info: 0x1549a966,
  TimestampScale: 0x2ad7b1,
  Tracks: 0x1654ae6b,
  TrackEntry: 0xae,
  TrackNumber: 0xd7,
  TrackUID: 0x73c5,
  TrackType: 0x83,
  CodecID: 0x86,
  CodecPrivate: 0x63a2,
  Language: 0x22b59c,
  LanguageBCP47: 0x22b59d,
  Name: 0x536e,
  ContentEncodings: 0x6d80,
  ContentEncoding: 0x6240,
  ContentCompression: 0x5034,
  ContentCompAlgo: 0x4254,
  ContentCompSettings: 0x4255,
  Cues: 0x1c53bb6b,
  CuePoint: 0xbb,
  CueTrackPositions: 0xb7,
  CueTrack: 0xf7,
  CueClusterPosition: 0xf1,
  CueRelativePosition: 0xf0,
  CueDuration: 0xb2,
  Cluster: 0x1f43b675,
  Timestamp: 0xe7,
  SimpleBlock: 0xa3,
  BlockGroup: 0xa0,
  Block: 0xa1,
  BlockDuration: 0x9b,
  Tags: 0x1254c367,
  Tag: 0x7373,
  Targets: 0x63c0,
  TagTrackUID: 0x63c5,
  SimpleTag: 0x67c8,
  TagName: 0x45a3,
  TagString: 0x4487,
} as const;

/** Segment children that can follow (or interrupt) clusters at the top level. */
const SEGMENT_CHILDREN = new Set<number>([
  ID.SeekHead,
  ID.Info,
  ID.Tracks,
  ID.Cues,
  ID.Cluster,
  ID.Tags,
  0x1941a469, // Attachments
  0x1043a770, // Chapters
]);

const TRACK_TYPE_SUBTITLE = 0x11;

const TEXT_CODECS: Record<string, MkvSubtitleKind> = {
  'S_TEXT/ASS': 'ass',
  'S_ASS': 'ass',
  'S_TEXT/SSA': 'ssa',
  'S_SSA': 'ssa',
  'S_TEXT/UTF8': 'srt',
  'S_TEXT/ASCII': 'srt',
  'S_TEXT/WEBVTT': 'vtt',
};

// ── EBML primitives ───────────────────────────────────────────────────────────

interface ElementHeader {
  id: number;
  /** Bytes of the ID + size fields. */
  headerLength: number;
  /** Data size, or null for "unknown" (live-streamed clusters). */
  size: number | null;
}

/** Reads an element header at `pos` in `buf`, or null if it doesn't fit. */
function readHeader(buf: Uint8Array, pos: number): ElementHeader | null {
  if (pos >= buf.length) return null;
  const first = buf[pos];
  const idLength = first >= 0x80 ? 1 : first >= 0x40 ? 2 : first >= 0x20 ? 3 : first >= 0x10 ? 4 : 0;
  if (!idLength || pos + idLength >= buf.length) return null;
  let id = 0;
  for (let i = 0; i < idLength; i++) id = id * 256 + buf[pos + i];

  const sizePos = pos + idLength;
  const sizeFirst = buf[sizePos];
  let sizeLength = 1;
  while (sizeLength <= 8 && !(sizeFirst & (0x80 >> (sizeLength - 1)))) sizeLength++;
  if (sizeLength > 8 || sizePos + sizeLength > buf.length) return null;
  let size = sizeFirst & (0xff >> sizeLength);
  let allOnes = size === 0xff >> sizeLength;
  for (let i = 1; i < sizeLength; i++) {
    const byte = buf[sizePos + i];
    size = size * 256 + byte;
    if (byte !== 0xff) allOnes = false;
  }
  return { id, headerLength: idLength + sizeLength, size: allOnes ? null : size };
}

function readUint(buf: Uint8Array, pos: number, length: number): number {
  let value = 0;
  for (let i = 0; i < length; i++) value = value * 256 + buf[pos + i];
  return value;
}

const utf8 = new TextDecoder('utf-8');

function readString(buf: Uint8Array, pos: number, length: number): string {
  // EBML strings may be zero-padded.
  let end = pos + length;
  while (end > pos && buf[end - 1] === 0) end--;
  return utf8.decode(buf.subarray(pos, end));
}

/** Iterates the children of a fully loaded master element. */
function* children(buf: Uint8Array, start = 0, end = buf.length): Generator<{ id: number; pos: number; size: number }> {
  let pos = start;
  while (pos < end) {
    const header = readHeader(buf, pos);
    if (!header || header.size === null) return;
    const dataPos = pos + header.headerLength;
    if (dataPos + header.size > end) return;
    yield { id: header.id, pos: dataPos, size: header.size };
    pos = dataPos + header.size;
  }
}

// ── Track metadata ────────────────────────────────────────────────────────────

interface Compression {
  algo: number;
  settings: Uint8Array;
}

interface TrackInfo {
  number: number;
  uid: number | null;
  type: number;
  codecId: string;
  codecPrivate: Uint8Array | null;
  language: string;
  name: string;
  compression: Compression | null;
}

function parseTrackEntry(buf: Uint8Array, start: number, end: number): TrackInfo {
  const track: TrackInfo = {
    number: 0,
    uid: null,
    type: 0,
    codecId: '',
    codecPrivate: null,
    language: 'eng', // Matroska's default when the element is absent
    name: '',
    compression: null,
  };
  let bcp47 = '';
  for (const el of children(buf, start, end)) {
    switch (el.id) {
      case ID.TrackNumber:
        track.number = readUint(buf, el.pos, el.size);
        break;
      case ID.TrackUID:
        track.uid = readUint(buf, el.pos, el.size);
        break;
      case ID.TrackType:
        track.type = readUint(buf, el.pos, el.size);
        break;
      case ID.CodecID:
        track.codecId = readString(buf, el.pos, el.size);
        break;
      case ID.CodecPrivate:
        track.codecPrivate = buf.slice(el.pos, el.pos + el.size);
        break;
      case ID.Language:
        track.language = readString(buf, el.pos, el.size);
        break;
      case ID.LanguageBCP47:
        bcp47 = readString(buf, el.pos, el.size);
        break;
      case ID.Name:
        track.name = readString(buf, el.pos, el.size);
        break;
      case ID.ContentEncodings:
        track.compression = parseCompression(buf, el.pos, el.pos + el.size);
        break;
    }
  }
  if (bcp47) track.language = bcp47;
  return track;
}

function parseCompression(buf: Uint8Array, start: number, end: number): Compression | null {
  for (const encoding of children(buf, start, end)) {
    if (encoding.id !== ID.ContentEncoding) continue;
    for (const el of children(buf, encoding.pos, encoding.pos + encoding.size)) {
      if (el.id !== ID.ContentCompression) continue;
      const compression: Compression = { algo: 0, settings: new Uint8Array(0) };
      for (const field of children(buf, el.pos, el.pos + el.size)) {
        if (field.id === ID.ContentCompAlgo) compression.algo = readUint(buf, field.pos, field.size);
        if (field.id === ID.ContentCompSettings) compression.settings = buf.slice(field.pos, field.pos + field.size);
      }
      return compression;
    }
  }
  return null;
}

async function inflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function decodePayload(track: TrackInfo, data: Uint8Array): Promise<string> {
  let bytes = data;
  if (track.compression) {
    if (track.compression.algo === 0) {
      bytes = await inflate(bytes);
    } else if (track.compression.algo === 3) {
      const joined = new Uint8Array(track.compression.settings.length + bytes.length);
      joined.set(track.compression.settings);
      joined.set(bytes, track.compression.settings.length);
      bytes = joined;
    }
    // bzlib / lzo (1, 2) aren't used for text in practice; decoding them as-is is the best we can do.
  }
  return readString(bytes, 0, bytes.length);
}

// ── Blocks ────────────────────────────────────────────────────────────────────

/** Block header: track number (EBML vint), int16 relative timestamp, flags. */
function parseBlockHeader(buf: Uint8Array, pos: number): { track: number; relTs: number; dataOffset: number } | null {
  const first = buf[pos];
  let length = 1;
  while (length <= 8 && !(first & (0x80 >> (length - 1)))) length++;
  if (length > 8 || pos + length + 3 > buf.length) return null;
  let track = first & (0xff >> length);
  for (let i = 1; i < length; i++) track = track * 256 + buf[pos + i];
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const relTs = view.getInt16(pos + length);
  return { track, relTs, dataOffset: length + 3 };
}

interface RawBlock {
  track: number;
  /** Cluster timestamp + block offset, in TimestampScale units. */
  ticks: number;
  durationTicks: number | null;
  data: Uint8Array;
}

/** Reads a BlockGroup's Block and BlockDuration from its fully loaded body. */
function parseBlockGroup(buf: Uint8Array, start: number, end: number, clusterTs: number): RawBlock | null {
  let block: RawBlock | null = null;
  let durationTicks: number | null = null;
  for (const el of children(buf, start, end)) {
    if (el.id === ID.BlockDuration) durationTicks = readUint(buf, el.pos, el.size);
    if (el.id === ID.Block) {
      const header = parseBlockHeader(buf, el.pos);
      if (!header) return null;
      block = {
        track: header.track,
        ticks: clusterTs + header.relTs,
        durationTicks: null,
        data: buf.slice(el.pos + header.dataOffset, el.pos + el.size),
      };
    }
  }
  if (block) block.durationTicks = durationTicks;
  return block;
}

// ── Segment layout ────────────────────────────────────────────────────────────

interface SegmentLayout {
  /** File offset of the Segment's data; Seek and Cue positions are relative to it. */
  segmentStart: number;
  segmentEnd: number;
  timestampScale: number;
  tracks: TrackInfo[];
  /** Absolute offsets of level-1 elements, from the SeekHead (or met while walking). */
  positions: Map<number, number>;
  /** First Cluster's absolute offset, if met during the header walk. */
  firstCluster: number | null;
}

/** Reads one complete level-1 element at `offset`. */
async function readElement(read: ReadBytes, offset: number, maxSize = 64 * 1024 * 1024) {
  const head = await read(offset, 12);
  const header = readHeader(head, 0);
  if (!header || header.size === null || header.size > maxSize) return null;
  const body = await read(offset + header.headerLength, header.size);
  return { id: header.id, body };
}

async function readLayout(read: ReadBytes, fileSize: number): Promise<SegmentLayout> {
  const head = await read(0, Math.min(fileSize, 64));
  const ebml = readHeader(head, 0);
  if (!ebml || ebml.id !== ID.EBML || ebml.size === null) throw new NotMatroskaError();
  const segmentOffset = ebml.headerLength + ebml.size;
  const segHead = await read(segmentOffset, 12);
  const segment = readHeader(segHead, 0);
  if (!segment || segment.id !== ID.Segment) throw new NotMatroskaError();
  const segmentStart = segmentOffset + segment.headerLength;
  const segmentEnd = segment.size === null ? fileSize : Math.min(fileSize, segmentStart + segment.size);

  const layout: SegmentLayout = {
    segmentStart,
    segmentEnd,
    timestampScale: 1_000_000,
    tracks: [],
    positions: new Map(),
    firstCluster: null,
  };

  // Walk the level-1 elements up to the first cluster, reading the small ones.
  let pos = segmentStart;
  let sawTracks = false;
  while (pos < segmentEnd) {
    const bytes = await read(pos, 12);
    const header = readHeader(bytes, 0);
    if (!header) break;
    if (!layout.positions.has(header.id)) layout.positions.set(header.id, pos);
    if (header.id === ID.Cluster) {
      layout.firstCluster = pos;
      break;
    }
    if (header.size === null) break;
    const dataPos = pos + header.headerLength;
    if (header.id === ID.SeekHead || header.id === ID.Info || header.id === ID.Tracks) {
      const body = await read(dataPos, header.size);
      if (header.id === ID.SeekHead) readSeekHead(body, layout);
      if (header.id === ID.Info) readInfo(body, layout);
      if (header.id === ID.Tracks) {
        layout.tracks = readTracks(body);
        sawTracks = true;
      }
    }
    pos = dataPos + header.size;
  }

  // Tracks / Info placed after the clusters (rare, but allowed) are found through the SeekHead.
  if (!sawTracks) {
    const at = layout.positions.get(ID.Tracks);
    const el = at !== undefined ? await readElement(read, at) : null;
    if (el?.id === ID.Tracks) layout.tracks = readTracks(el.body);
  }
  return layout;
}

function readSeekHead(body: Uint8Array, layout: SegmentLayout) {
  for (const seek of children(body)) {
    if (seek.id !== ID.Seek) continue;
    let id = 0;
    let position: number | null = null;
    for (const el of children(body, seek.pos, seek.pos + seek.size)) {
      if (el.id === ID.SeekID) id = readUint(body, el.pos, el.size);
      if (el.id === ID.SeekPosition) position = readUint(body, el.pos, el.size);
    }
    if (id && position !== null && !layout.positions.has(id)) {
      layout.positions.set(id, layout.segmentStart + position);
    }
  }
}

function readInfo(body: Uint8Array, layout: SegmentLayout) {
  for (const el of children(body)) {
    if (el.id === ID.TimestampScale) layout.timestampScale = readUint(body, el.pos, el.size) || 1_000_000;
  }
}

function readTracks(body: Uint8Array): TrackInfo[] {
  const tracks: TrackInfo[] = [];
  for (const el of children(body)) {
    if (el.id === ID.TrackEntry) tracks.push(parseTrackEntry(body, el.pos, el.pos + el.size));
  }
  return tracks;
}

/** mkvmerge's per-track NUMBER_OF_FRAMES statistics tag, keyed by TrackUID. */
async function readFrameCounts(read: ReadBytes, layout: SegmentLayout): Promise<Map<number, number>> {
  const counts = new Map<number, number>();
  const at = layout.positions.get(ID.Tags);
  if (at === undefined) return counts;
  const el = await readElement(read, at, 16 * 1024 * 1024);
  if (el?.id !== ID.Tags) return counts;
  for (const tag of children(el.body)) {
    if (tag.id !== ID.Tag) continue;
    let uid: number | null = null;
    let frames: number | null = null;
    for (const part of children(el.body, tag.pos, tag.pos + tag.size)) {
      if (part.id === ID.Targets) {
        for (const target of children(el.body, part.pos, part.pos + part.size)) {
          if (target.id === ID.TagTrackUID) uid = readUint(el.body, target.pos, target.size);
        }
      }
      if (part.id === ID.SimpleTag) {
        let name = '';
        let value = '';
        for (const field of children(el.body, part.pos, part.pos + part.size)) {
          if (field.id === ID.TagName) name = readString(el.body, field.pos, field.size);
          if (field.id === ID.TagString) value = readString(el.body, field.pos, field.size);
        }
        if (name === 'NUMBER_OF_FRAMES') frames = Number(value);
      }
    }
    if (uid !== null && frames !== null && Number.isFinite(frames)) counts.set(uid, frames);
  }
  return counts;
}

// ── Cues fast path ────────────────────────────────────────────────────────────

interface CueRef {
  track: number;
  cluster: number;
  relative: number;
  durationTicks: number | null;
}

async function readCueRefs(read: ReadBytes, layout: SegmentLayout, wanted: Set<number>): Promise<CueRef[] | null> {
  const at = layout.positions.get(ID.Cues);
  if (at === undefined) return null;
  const el = await readElement(read, at);
  if (el?.id !== ID.Cues) return null;
  const refs: CueRef[] = [];
  for (const point of children(el.body)) {
    if (point.id !== ID.CuePoint) continue;
    for (const pos of children(el.body, point.pos, point.pos + point.size)) {
      if (pos.id !== ID.CueTrackPositions) continue;
      let track = 0;
      let cluster: number | null = null;
      let relative: number | null = null;
      let durationTicks: number | null = null;
      for (const field of children(el.body, pos.pos, pos.pos + pos.size)) {
        if (field.id === ID.CueTrack) track = readUint(el.body, field.pos, field.size);
        if (field.id === ID.CueClusterPosition) cluster = readUint(el.body, field.pos, field.size);
        if (field.id === ID.CueRelativePosition) relative = readUint(el.body, field.pos, field.size);
        if (field.id === ID.CueDuration) durationTicks = readUint(el.body, field.pos, field.size);
      }
      // Without CueRelativePosition the block could be anywhere in a multi-MB cluster.
      if (wanted.has(track) && cluster !== null && relative !== null) {
        refs.push({ track, cluster: layout.segmentStart + cluster, relative, durationTicks });
      }
    }
  }
  return refs;
}

async function readBlocksFromCues(
  read: ReadBytes,
  refs: CueRef[],
  onBlock: (block: RawBlock) => Promise<void>,
  onProgress: (fraction: number) => void,
  signal?: AbortSignal,
) {
  const clusterTs = new Map<number, { ts: number; dataStart: number }>();
  let done = 0;
  for (const ref of refs) {
    signal?.throwIfAborted();
    let cluster = clusterTs.get(ref.cluster);
    if (!cluster) {
      const head = await read(ref.cluster, 32);
      const header = readHeader(head, 0);
      if (!header || header.id !== ID.Cluster) continue;
      const dataStart = ref.cluster + header.headerLength;
      // The Timestamp is required to be the cluster's first child.
      const tsHeader = readHeader(head, header.headerLength);
      if (!tsHeader || tsHeader.id !== ID.Timestamp || tsHeader.size === null) continue;
      cluster = { ts: readUint(head, header.headerLength + tsHeader.headerLength, tsHeader.size), dataStart };
      clusterTs.set(ref.cluster, cluster);
    }
    const blockPos = cluster.dataStart + ref.relative;
    const head = await read(blockPos, 12);
    const header = readHeader(head, 0);
    if (!header || header.size === null || header.size > 4 * 1024 * 1024) continue;
    const body = await read(blockPos + header.headerLength, header.size);
    let block: RawBlock | null = null;
    if (header.id === ID.BlockGroup) {
      block = parseBlockGroup(body, 0, body.length, cluster.ts);
    } else if (header.id === ID.SimpleBlock) {
      const bh = parseBlockHeader(body, 0);
      if (bh) {
        block = {
          track: bh.track,
          ticks: cluster.ts + bh.relTs,
          durationTicks: ref.durationTicks,
          data: body.slice(bh.dataOffset),
        };
      }
    }
    if (block && block.track === ref.track) await onBlock(block);
    done++;
    if (done % 50 === 0) onProgress(done / refs.length);
  }
  onProgress(1);
}

// ── Full scan ─────────────────────────────────────────────────────────────────

const SCAN_CHUNK = 16 * 1024 * 1024;

/** Sequential reader over the file with a sliding window. */
class WindowReader {
  private buf: Uint8Array = new Uint8Array(0);
  private bufStart = 0;
  private readonly read: ReadBytes;
  private readonly fileSize: number;

  constructor(read: ReadBytes, fileSize: number) {
    this.read = read;
    this.fileSize = fileSize;
  }

  /** Makes `[pos, pos + length)` available; returns the buffer and the offset of `pos` in it. */
  async view(pos: number, length: number): Promise<{ buf: Uint8Array; at: number }> {
    const end = Math.min(this.fileSize, pos + length);
    if (pos < this.bufStart || end > this.bufStart + this.buf.length) {
      this.bufStart = pos;
      this.buf = await this.read(pos, Math.min(this.fileSize - pos, Math.max(SCAN_CHUNK, length)));
    }
    return { buf: this.buf, at: pos - this.bufStart };
  }
}

async function scanClusters(
  read: ReadBytes,
  fileSize: number,
  layout: SegmentLayout,
  wanted: Set<number>,
  onBlock: (block: RawBlock) => Promise<void>,
  onProgress: (fraction: number) => void,
  signal?: AbortSignal,
) {
  const reader = new WindowReader(read, fileSize);
  const start = layout.firstCluster ?? layout.positions.get(ID.Cluster) ?? layout.segmentStart;
  const span = Math.max(1, layout.segmentEnd - start);
  let pos = start;
  let clusterTs = 0;
  let lastReport = 0;

  while (pos < layout.segmentEnd) {
    const { buf, at } = await reader.view(pos, 16);
    const header = readHeader(buf, at);
    if (!header) break;
    const dataPos = pos + header.headerLength;

    if (header.id === ID.Cluster) {
      // Step into the cluster rather than over it, whether or not its size is known.
      pos = dataPos;
    } else if (header.id === ID.Timestamp && header.size !== null) {
      const v = await reader.view(dataPos, header.size);
      clusterTs = readUint(v.buf, v.at, header.size);
      pos = dataPos + header.size;
    } else if ((header.id === ID.SimpleBlock || header.id === ID.BlockGroup) && header.size !== null) {
      const peek = await reader.view(dataPos, Math.min(header.size, 32));
      let track: number | null = null;
      if (header.id === ID.SimpleBlock) {
        track = parseBlockHeader(peek.buf, peek.at)?.track ?? null;
      } else {
        // A BlockGroup usually starts with its Block.
        const inner = readHeader(peek.buf, peek.at);
        if (inner?.id === ID.Block) track = parseBlockHeader(peek.buf, peek.at + inner.headerLength)?.track ?? null;
        else track = -1; // Unusual layout: read the whole group to find out.
      }
      if (track === -1 || (track !== null && wanted.has(track))) {
        const v = await reader.view(dataPos, header.size);
        const body = v.buf.subarray(v.at, v.at + header.size);
        let block: RawBlock | null = null;
        if (header.id === ID.BlockGroup) {
          block = parseBlockGroup(body, 0, body.length, clusterTs);
        } else {
          const bh = parseBlockHeader(body, 0);
          if (bh) block = { track: bh.track, ticks: clusterTs + bh.relTs, durationTicks: null, data: body.slice(bh.dataOffset) };
        }
        if (block && wanted.has(block.track)) await onBlock(block);
      }
      pos = dataPos + header.size;
    } else if (header.size === null) {
      // Unknown-size element other than a cluster: nothing sane to skip to.
      break;
    } else if (SEGMENT_CHILDREN.has(header.id) || header.id === 0xec /* Void */ || header.id === 0xbf /* CRC-32 */) {
      pos = dataPos + header.size;
    } else {
      // Any other cluster child (BlockAdditions, EncryptedBlock, …): skip it.
      pos = dataPos + header.size;
    }

    if (pos - lastReport > SCAN_CHUNK) {
      lastReport = pos;
      signal?.throwIfAborted();
      onProgress((pos - start) / span);
    }
  }
  onProgress(1);
}

// ── Entry point ───────────────────────────────────────────────────────────────

export async function extractMkvSubtitles(
  read: ReadBytes,
  fileSize: number,
  { onProgress = () => {}, signal, forceScan = false }: ExtractOptions = {},
): Promise<MkvSubtitleResult> {
  const layout = await readLayout(read, fileSize);
  const subtitleTracks = layout.tracks.filter((t) => t.type === TRACK_TYPE_SUBTITLE || t.codecId.startsWith('S_'));
  const textInfos = subtitleTracks.filter((t) => t.codecId in TEXT_CODECS);
  const imageTracks: MkvImageTrack[] = subtitleTracks
    .filter((t) => !(t.codecId in TEXT_CODECS))
    .map((t) => ({ number: t.number, codecId: t.codecId, language: t.language, name: t.name }));

  const textTracks: MkvTextTrack[] = textInfos.map((t) => ({
    number: t.number,
    kind: TEXT_CODECS[t.codecId],
    codecId: t.codecId,
    language: t.language,
    name: t.name,
    codecPrivate: t.codecPrivate ? readString(t.codecPrivate, 0, t.codecPrivate.length) : '',
    blocks: [],
  }));
  if (!textTracks.length) return { textTracks, imageTracks, method: 'none' };

  const byNumber = new Map(textTracks.map((t) => [t.number, t]));
  const infoByNumber = new Map(textInfos.map((t) => [t.number, t]));
  const wanted = new Set(byNumber.keys());
  const ticksToMs = (ticks: number) => (ticks * layout.timestampScale) / 1_000_000;

  const collect = async (block: RawBlock) => {
    const track = byNumber.get(block.track);
    const info = infoByNumber.get(block.track);
    if (!track || !info) return;
    track.blocks.push({
      startMs: Math.round(ticksToMs(block.ticks)),
      durationMs: block.durationTicks === null ? null : Math.round(ticksToMs(block.durationTicks)),
      payload: await decodePayload(info, block.data),
    });
  };

  let method: MkvSubtitleResult['method'] = 'scan';
  if (!forceScan) {
    const refs = await readCueRefs(read, layout, wanted);
    if (refs) {
      const counts = new Map<number, number>();
      for (const ref of refs) counts.set(ref.track, (counts.get(ref.track) ?? 0) + 1);
      const frameCounts = await readFrameCounts(read, layout);
      // The index is only trusted when it covers every text track and, where mkvmerge
      // recorded a frame count, every block of it.
      const complete = textInfos.every((t) => {
        const indexed = counts.get(t.number) ?? 0;
        const expected = t.uid !== null ? frameCounts.get(t.uid) : undefined;
        return indexed > 0 && (expected === undefined || indexed >= expected);
      });
      if (complete) {
        await readBlocksFromCues(read, refs, collect, onProgress, signal);
        method = 'cues';
      }
    }
  }
  if (method === 'scan') {
    await scanClusters(read, fileSize, layout, wanted, collect, onProgress, signal);
  }

  for (const track of textTracks) track.blocks.sort((a, b) => a.startMs - b.startMs);
  return { textTracks, imageTracks, method };
}

/** `read` for a browser File / Blob. */
export function blobReader(blob: Blob): ReadBytes {
  return async (offset, length) => new Uint8Array(await blob.slice(offset, offset + length).arrayBuffer());
}
