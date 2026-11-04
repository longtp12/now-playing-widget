import wasmUrl from 'mediainfo.js/MediaInfoModule.wasm?url';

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

/**
 * Reads a video's chapter markers (MP4 / MOV / MKV / WebM) without decoding it.
 * MediaInfo pulls only the byte ranges it needs through `File.slice`, so even a
 * multi-GB file is read in about a second and never leaves the computer. The
 * WebAssembly build is loaded on first use, so it stays out of the overlay pages.
 */
export async function readVideoChapters(file: File): Promise<VideoChapters> {
  const { default: mediaInfoFactory } = await import('mediainfo.js');
  const mediaInfo = await mediaInfoFactory({ format: 'object', locateFile: () => wasmUrl });
  try {
    const result = await mediaInfo.analyzeData(
      file.size,
      async (size, offset) => new Uint8Array(await file.slice(offset, offset + size).arrayBuffer()),
    );
    const tracks = result.media?.track ?? [];

    const general = tracks.find((t) => t['@type'] === 'General');
    const seconds = general && 'Duration' in general ? Number(general.Duration) : NaN;

    const menu = tracks.find((t) => t['@type'] === 'Menu' && t.extra);
    const chapters: VideoChapter[] = [];
    for (const [key, value] of Object.entries(menu?.extra ?? {})) {
      const match = CHAPTER_KEY.exec(key);
      if (!match || typeof value !== 'string') continue;
      const [, h, m, s, ms] = match.map(Number);
      chapters.push({ startMs: ((h * 60 + m) * 60 + s) * 1000 + ms, title: value.replace(LANGUAGE_PREFIX, '').trim() });
    }
    chapters.sort((a, b) => a.startMs - b.startMs);

    return { durationMs: Number.isFinite(seconds) ? Math.round(seconds * 1000) : null, chapters };
  } finally {
    mediaInfo.close();
  }
}
