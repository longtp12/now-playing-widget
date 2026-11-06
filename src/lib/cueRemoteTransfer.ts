/**
 * Large payloads (subtitles) over the cue room's Supabase broadcast channel. One broadcast
 * message is capped at a few hundred KB, so a value is sent as gzip + base64, split into
 * numbered chunks, and put back together on the other side.
 */

/** One piece of a transfer. `id` names the transfer; chunks arrive as `index` 0…count-1. */
export interface TransferChunk {
  id: string;
  index: number;
  count: number;
  data: string;
}

/** Characters of base64 per message, well under Supabase's per-message limit. */
const CHUNK_CHARS = 120_000;
/** ~9.6 MB of compressed data: far more than any show's subtitles. */
export const MAX_TRANSFER_CHUNKS = 80;
/** Refuse anything that inflates past this, so a hostile upload can't exhaust memory. */
export const MAX_TRANSFER_BYTES = 24 * 1024 * 1024;
/** A transfer still incomplete after this long is dropped. */
const TRANSFER_TTL_MS = 120_000;
/** At most this many transfers in flight at once; the oldest is dropped beyond it. */
const MAX_OPEN_TRANSFERS = 4;

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

function fromBase64(text: string): Uint8Array<ArrayBuffer> {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** Gzips `value` as JSON and splits it into chunks for one transfer `id`. */
export async function encodeTransfer(id: string, value: unknown): Promise<TransferChunk[]> {
  const json = new TextEncoder().encode(JSON.stringify(value));
  const stream = new Blob([json]).stream().pipeThrough(new CompressionStream('gzip'));
  const text = toBase64(new Uint8Array(await new Response(stream).arrayBuffer()));
  const count = Math.max(1, Math.ceil(text.length / CHUNK_CHARS));
  if (count > MAX_TRANSFER_CHUNKS) throw new Error('Too large to send through the remote room');
  return Array.from({ length: count }, (_, index) => ({
    id,
    index,
    count,
    data: text.slice(index * CHUNK_CHARS, (index + 1) * CHUNK_CHARS),
  }));
}

/** Inflates and parses a finished transfer, giving up past `MAX_TRANSFER_BYTES`. */
export async function decodeTransfer(chunks: string[]): Promise<unknown> {
  const compressed = fromBase64(chunks.join(''));
  const reader = new Blob([compressed]).stream().pipeThrough(new DecompressionStream('gzip')).getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_TRANSFER_BYTES) {
      void reader.cancel();
      throw new Error('Too large to receive through the remote room');
    }
    parts.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.byteLength;
  }
  return JSON.parse(new TextDecoder().decode(bytes));
}

function isChunk(value: unknown): value is TransferChunk {
  if (typeof value !== 'object' || value === null) return false;
  const c = value as Record<string, unknown>;
  return (
    typeof c.id === 'string' &&
    c.id.length <= 64 &&
    typeof c.data === 'string' &&
    Number.isInteger(c.index) &&
    Number.isInteger(c.count) &&
    (c.count as number) >= 1 &&
    (c.count as number) <= MAX_TRANSFER_CHUNKS &&
    (c.index as number) >= 0 &&
    (c.index as number) < (c.count as number)
  );
}

interface OpenTransfer {
  parts: (string | undefined)[];
  received: number;
  startedAt: number;
}

/** Collects chunks; `add` returns a transfer's chunks, in order, once the last one is in. */
export class TransferAssembler {
  private open = new Map<string, OpenTransfer>();

  add(value: unknown): { id: string; chunks: string[] } | null {
    if (!isChunk(value)) return null;
    const now = Date.now();
    for (const [id, t] of this.open) if (now - t.startedAt > TRANSFER_TTL_MS) this.open.delete(id);

    let transfer = this.open.get(value.id);
    if (!transfer) {
      if (this.open.size >= MAX_OPEN_TRANSFERS) {
        const oldest = this.open.keys().next().value;
        if (oldest !== undefined) this.open.delete(oldest);
      }
      transfer = { parts: new Array<string | undefined>(value.count), received: 0, startedAt: now };
      this.open.set(value.id, transfer);
    }
    if (transfer.parts.length !== value.count || transfer.parts[value.index] !== undefined) return null;
    transfer.parts[value.index] = value.data;
    transfer.received += 1;
    if (transfer.received < value.count) return null;
    this.open.delete(value.id);
    return { id: value.id, chunks: transfer.parts as string[] };
  }

  clear() {
    this.open.clear();
  }
}

/** FNV-1a over a string: a cheap fingerprint to tell whether subtitle tracks changed. */
export function hashString(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `${(h >>> 0).toString(36)}-${text.length.toString(36)}`;
}
