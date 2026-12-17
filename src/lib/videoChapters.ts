import wasmUrl from 'mediainfo.js/MediaInfoModule.wasm?url';
import { coverThumbnail } from './coverArt';

export interface VideoChapter {
  startMs: number;
  title: string;
}

export interface VideoChapters {
  durationMs: number | null;
  chapters: VideoChapter[];
}

export const VIDEO_FILE_ACCEPT = 'video/*,.mp4,.m4v,.mov,.mkv,.webm';

export function isVideoFile(file: File): boolean {
  return file.type.startsWith('video/') || /\.(mp4|m4v|mov|mkv|webm)$/i.test(file.name);
}

/** MediaInfo keys chapters by start time: `_hh_mm_ss_mmm`. */
const CHAPTER_KEY = /^_(\d+)_(\d{2})_(\d{2})_(\d{3})$/;
/** Matroska chapter names carry their language, e.g. `en:Opening Song`. */
const LANGUAGE_PREFIX = /^(?:[a-z]{2,3}(?:-[A-Za-z0-9]+)?)?:/;

/** Song files a playlist show can play: anything an OBS Media Source opens. */
export const MEDIA_FILE_ACCEPT = `${VIDEO_FILE_ACCEPT},audio/*,.mp3,.m4a,.aac,.wav,.flac,.ogg,.opus`;

export function isAudioFile(file: File): boolean {
  return file.type.startsWith('audio/') || /\.(mp3|m4a|aac|wav|flac|ogg|opus)$/i.test(file.name);
}

export function isMediaFile(file: File): boolean {
  return isVideoFile(file) || isAudioFile(file);
}

export interface MediaInfo extends VideoChapters {
  /** Tags from the file, '' when it has none. */
  title: string;
  artist: string;
  album: string;
  /** The embedded album cover as a small JPEG `data:` URL, or null (see `coverThumbnail`). */
  coverUrl: string | null;
}

function tag(track: Record<string, unknown> | undefined, ...keys: string[]): string {
  for (const key of keys) {
    const value = track?.[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

/**
 * Reads a media file's length, chapter markers (MP4 / MOV / MKV / WebM) and title /
 * artist / album tags and embedded cover without decoding it. MediaInfo pulls only the byte ranges it needs
 * through `File.slice`, so even a multi-GB file is read in about a second and never
 * leaves the computer. The WebAssembly build is loaded on first use, so it stays out of
 * the overlay pages.
 */
export async function readMediaInfo(file: File, { cover = false }: { cover?: boolean } = {}): Promise<MediaInfo> {
  const { default: mediaInfoFactory } = await import('mediainfo.js');
  const mediaInfo = await mediaInfoFactory({ format: 'object', coverData: cover, locateFile: () => wasmUrl });
  try {
    const result = await mediaInfo.analyzeData(
      file.size,
      async (size, offset) => new Uint8Array(await file.slice(offset, offset + size).arrayBuffer()),
    );
    const tracks = result.media?.track ?? [];

    const general = tracks.find((t) => t['@type'] === 'General');
    const seconds = general && 'Duration' in general ? Number(general.Duration) : NaN;
    const tags = general as unknown as Record<string, unknown> | undefined;

    const menu = tracks.find((t) => t['@type'] === 'Menu' && t.extra);
    const chapters: VideoChapter[] = [];
    for (const [key, value] of Object.entries(menu?.extra ?? {})) {
      const match = CHAPTER_KEY.exec(key);
      if (!match || typeof value !== 'string') continue;
      const [, h, m, s, ms] = match.map(Number);
      chapters.push({ startMs: ((h * 60 + m) * 60 + s) * 1000 + ms, title: value.replace(LANGUAGE_PREFIX, '').trim() });
    }
    chapters.sort((a, b) => a.startMs - b.startMs);

    return {
      durationMs: Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds * 1000) : null,
      chapters,
      title: tag(tags, 'Title', 'Track'),
      artist: tag(tags, 'Performer', 'Artist', 'Album_Performer'),
      album: tag(tags, 'Album'),
      coverUrl: cover ? await coverThumbnail(tag(tags, 'Cover_Data'), tag(tags, 'Cover_Mime')) : null,
    };
  } finally {
    mediaInfo.close();
  }
}

/** A video's length and chapter markers (see `readMediaInfo`). */
export async function readVideoChapters(file: File): Promise<VideoChapters> {
  const { durationMs, chapters } = await readMediaInfo(file);
  return { durationMs, chapters };
}
