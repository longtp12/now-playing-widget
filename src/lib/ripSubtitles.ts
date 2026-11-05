import { isSubtitleFile, makeTrackId, mkvTrackToEvents, parseSubtitleFile } from './subtitles';
import type { MkvImageTrack, MkvSubtitleResult } from './mkvSubtitles';
import type { MkvWorkerMessage, MkvWorkerRequest } from './mkvSubtitles.worker';
import type { SubtitleTrack } from '../types/subtitles';

export interface RipResult {
  fileName: string;
  tracks: SubtitleTrack[];
  /** Image-based tracks (PGS, VobSub) found but not readable as text. */
  imageTracks: MkvImageTrack[];
}

export interface RipJob {
  promise: Promise<RipResult>;
  cancel: () => void;
}

export class RipCancelledError extends Error {
  constructor() {
    super('Cancelled');
    this.name = 'RipCancelledError';
  }
}

function toTracks(result: MkvSubtitleResult): SubtitleTrack[] {
  const taken = new Set<string>();
  return result.textTracks
    .map((t) => ({
      id: makeTrackId(t.language, taken),
      language: t.language,
      name: t.name,
      events: mkvTrackToEvents(t),
    }))
    .filter((t) => t.events.length > 0);
}

/**
 * Reads subtitle tracks from a video (Matroska, in a worker) or a standalone .ass / .srt / .vtt
 * file. Nothing is uploaded: the browser reads the local file directly.
 */
export function ripSubtitles(file: File, onProgress: (fraction: number) => void): RipJob {
  if (isSubtitleFile(file)) {
    const promise = file.text().then((text) => {
      const taken = new Set<string>();
      const events = parseSubtitleFile(file.name, text);
      return {
        fileName: file.name,
        tracks: events.length ? [{ id: makeTrackId('', taken), language: '', name: file.name, events }] : [],
        imageTracks: [],
      };
    });
    return { promise, cancel: () => {} };
  }

  const worker = new Worker(new URL('./mkvSubtitles.worker.ts', import.meta.url), { type: 'module' });
  let rejectJob: (err: Error) => void = () => {};
  const promise = new Promise<RipResult>((resolve, reject) => {
    rejectJob = reject;
    worker.onmessage = (event: MessageEvent<MkvWorkerMessage>) => {
      const message = event.data;
      if (message.type === 'progress') {
        onProgress(message.fraction);
        return;
      }
      worker.terminate();
      if (message.type === 'error') reject(new Error(message.message));
      else resolve({ fileName: file.name, tracks: toTracks(message.result), imageTracks: message.result.imageTracks });
    };
    worker.onerror = (event) => {
      worker.terminate();
      reject(new Error(event.message || 'The subtitle reader crashed'));
    };
    worker.postMessage({ file } satisfies MkvWorkerRequest);
  });
  return {
    promise,
    cancel: () => {
      worker.terminate();
      rejectJob(new RipCancelledError());
    },
  };
}
