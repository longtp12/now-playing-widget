/**
 * `setTimeout` that runs in a Web Worker. Browsers slow timers in background tabs to
 * about once a second, which would make playlist fades and cold starts late; worker
 * timers are slowed far less. Falls back to a plain timer where workers aren't available.
 */

type Callback = () => void;

const WORKER_SOURCE = `
const timers = new Map();
onmessage = (e) => {
  const { id, ms, cancel } = e.data;
  if (cancel) { clearTimeout(timers.get(id)); timers.delete(id); return; }
  timers.set(id, setTimeout(() => { timers.delete(id); postMessage(id); }, ms));
};
`;

let worker: Worker | null | undefined;
const callbacks = new Map<number, Callback>();
let nextId = 0;

function getWorker(): Worker | null {
  if (worker !== undefined) return worker;
  try {
    const url = URL.createObjectURL(new Blob([WORKER_SOURCE], { type: 'text/javascript' }));
    worker = new Worker(url);
    worker.onmessage = (e: MessageEvent<number>) => {
      const cb = callbacks.get(e.data);
      callbacks.delete(e.data);
      cb?.();
    };
  } catch {
    worker = null;
  }
  return worker;
}

/** Runs `fn` after `ms`; returns a function that cancels it. */
export function workerTimeout(fn: Callback, ms: number): () => void {
  const w = getWorker();
  if (!w) {
    const id = setTimeout(fn, ms);
    return () => clearTimeout(id);
  }
  const id = ++nextId;
  callbacks.set(id, fn);
  w.postMessage({ id, ms: Math.max(0, ms) });
  return () => {
    if (!callbacks.delete(id)) return;
    w.postMessage({ id, cancel: true });
  };
}

/** Resolves after `ms`, on the worker clock. */
export function workerSleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    workerTimeout(resolve, ms);
  });
}
