/// <reference lib="webworker" />
import { blobReader, extractMkvSubtitles, type MkvSubtitleResult } from './mkvSubtitles';

export type MkvWorkerRequest = { file: File };

export type MkvWorkerMessage =
  | { type: 'progress'; fraction: number }
  | { type: 'done'; result: MkvSubtitleResult }
  | { type: 'error'; message: string };

/**
 * Runs the subtitle rip off the main thread. The File is passed by reference (structured
 * clone of a File doesn't copy its bytes), and only the bytes the extractor asks for are read.
 * The panel cancels by terminating the worker.
 */
self.onmessage = async (event: MessageEvent<MkvWorkerRequest>) => {
  const post = (message: MkvWorkerMessage) => self.postMessage(message);
  try {
    const { file } = event.data;
    const result = await extractMkvSubtitles(blobReader(file), file.size, {
      onProgress: (fraction) => post({ type: 'progress', fraction }),
    });
    post({ type: 'done', result });
  } catch (err) {
    post({ type: 'error', message: err instanceof Error ? err.message : String(err) });
  }
};
