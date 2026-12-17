import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  CMD_DATA,
  KIND,
  PATCH_COUNT,
  SCENE_COUNT,
  hasKind,
  msgLoadPatch,
  msgQueryPatch,
  msgQueryPatchNames,
  msgQueryScene,
  msgScene,
  parseFrame,
  parsePatchImage,
  parsePatchNames,
  readU32,
  replyBody,
} from '../lib/ampero';

/** Where the connection to the pedal stands. */
export type AmperoLink =
  /** No Web MIDI here (Safari, Firefox, an insecure page). */
  | 'unsupported'
  /** Not connected yet: Connect asks the browser for MIDI. */
  | 'off'
  | 'asking'
  /** The browser (or the user) refused MIDI with SysEx. */
  | 'denied'
  /** MIDI works, but no Ampero port is plugged in. */
  | 'no-device'
  | 'connected';

/**
 * Which tab switches automatically. Every tab of this app in one browser shares the same
 * MIDI ports, so only one control panel (the holder of a browser lock) follows the songs, or
 * every switch would go out twice. `editor`: a page that never switches by itself (/ampero);
 * its clicks still send.
 */
export type AmperoRole = 'switcher' | 'other-tab' | 'editor';

export interface Ampero {
  link: AmperoLink;
  role: AmperoRole;
  /** The MIDI output in use. */
  portName: string | null;
  /** Every MIDI output the browser sees, for picking another one by hand. */
  ports: string[];
  error: string | null;
  /** The 300 patch names as last read from the pedal (kept between visits), or null. */
  patchNames: string[] | null;
  /** When the names were read (ms since epoch). */
  patchNamesAt: number | null;
  readingPatches: boolean;
  /** The pedal's patch, as last sent or reported by the pedal; null when unknown. */
  currentPatch: number | null;
  currentScene: number | null;
  /** Scene names of `currentPatch`, when the pedal has sent them (it does after a footswitch patch change). */
  sceneNames: string[] | null;
  /** Automatic switching is on (the songs' tones are sent as they come up). */
  auto: boolean;
  setAuto: (on: boolean) => void;
  /** Connected: clicks can send. */
  canSend: boolean;
  /** Connected, and this tab is the one that switches automatically. */
  canSwitch: boolean;
  /** Asks the browser for MIDI with SysEx. Call from a click: Chrome shows a prompt the first time. */
  connect: () => Promise<void>;
  choosePort: (name: string) => void;
  /** Makes this tab the one that switches (another tab of the app was). */
  takeOver: () => void;
  readPatches: () => Promise<void>;
  /** Asks the pedal for its current patch and scene. */
  sync: () => Promise<void>;
  /**
   * Sends a tone: the patch (skipped when the pedal is already on it, so the sound doesn't
   * drop), then the scene. `at` is a `performance.now()` time to send at; omitted: now.
   */
  apply: (tone: { patch?: number; scene?: number }, opts?: { at?: number; forcePatch?: boolean }) => void;
}

const LOCK_NAME = 'now-playing-widget.ampero';
const NAMES_KEY = 'ampero.patchNames';
const AUTO_KEY = 'ampero.auto';
const PORT_KEY = 'ampero.port';
const AMPERO_PORT = /ampero/i;
/** The scene goes this long after a patch load, so it lands on the new patch. */
const SCENE_AFTER_PATCH_MS = 60;
const REQUEST_TIMEOUT_MS = 2_000;
const NAMES_TIMEOUT_MS = 6_000;

function readJson<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function store(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Private window: not remembered.
  }
}

function loadNames(): { names: string[]; at: number } | null {
  const v = readJson<{ names?: unknown; at?: unknown }>(NAMES_KEY);
  if (!v || !Array.isArray(v.names) || v.names.length !== PATCH_COUNT || typeof v.at !== 'number') return null;
  return { names: v.names.map((n) => (typeof n === 'string' ? n : '')), at: v.at };
}

function message(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

/** Picks the Ampero's port: the saved choice, else a name with "Ampero" (preferring one without a "2" second port). */
function pickPort<T extends MIDIPort>(ports: T[], preferred: string | null): T | null {
  if (preferred) {
    const saved = ports.find((p) => p.name === preferred);
    if (saved) return saved;
  }
  const matches = ports.filter((p) => AMPERO_PORT.test(p.name ?? ''));
  return matches.find((p) => !/\b(MIDIIN|MIDIOUT)2\b|\b2$/.test(p.name ?? '')) ?? matches[0] ?? null;
}

interface Pending {
  accept: (payload: Uint8Array) => boolean;
  resolve: (payload: Uint8Array) => void;
  reject: (err: Error) => void;
}

/**
 * The Hotone Ampero II Stage on USB, through Web MIDI with SysEx (Chrome or Edge). Sends
 * patch loads and scene switches, reads the patch names, and follows the patch changes the
 * pedal reports. Nothing here writes the pedal's settings.
 */
export function useAmpero({ switching }: { switching: boolean }): Ampero {
  const supported = typeof navigator !== 'undefined' && 'requestMIDIAccess' in navigator && window.isSecureContext;
  const [link, setLink] = useState<AmperoLink>(supported ? 'off' : 'unsupported');
  const [role, setRole] = useState<AmperoRole>(switching ? 'switcher' : 'editor');
  const [access, setAccess] = useState<MIDIAccess | null>(null);
  const [outputs, setOutputs] = useState<MIDIOutput[]>([]);
  const [inputs, setInputs] = useState<MIDIInput[]>([]);
  const [preferredPort, setPreferredPort] = useState<string | null>(() => {
    try {
      return localStorage.getItem(PORT_KEY);
    } catch {
      return null;
    }
  });
  const [error, setError] = useState<string | null>(null);
  const [names, setNames] = useState(loadNames);
  const [readingPatches, setReadingPatches] = useState(false);
  const [currentPatch, setCurrentPatch] = useState<number | null>(null);
  const [currentScene, setCurrentScene] = useState<number | null>(null);
  const [sceneNames, setSceneNames] = useState<string[] | null>(null);
  const [auto, setAutoState] = useState(() => readJson<boolean>(AUTO_KEY) ?? true);

  const output = useMemo(() => pickPort(outputs, preferredPort), [outputs, preferredPort]);
  const input = useMemo(() => {
    if (!output) return null;
    return inputs.find((i) => i.name === output.name) ?? pickPort(inputs, null);
  }, [inputs, output]);

  const connected = access !== null && output !== null && output.state === 'connected';
  const effectiveLink: AmperoLink = access === null ? link : connected ? 'connected' : 'no-device';
  const canSend = effectiveLink === 'connected';
  const canSwitch = canSend && role === 'switcher';

  const outputRef = useRef<MIDIOutput | null>(null);
  useEffect(() => {
    outputRef.current = canSend ? output : null;
  }, [canSend, output]);
  const currentPatchRef = useRef<number | null>(null);
  useEffect(() => {
    currentPatchRef.current = currentPatch;
  }, [currentPatch]);

  // ── Connecting ──
  const connect = useCallback(async () => {
    if (!supported) return;
    setLink('asking');
    setError(null);
    try {
      setAccess(await navigator.requestMIDIAccess({ sysex: true }));
    } catch (err) {
      setLink('denied');
      setError(
        `${message(err, 'MIDI was refused').replace(/\.+$/, '')}. ` +
          'Allow MIDI for this site (the lock icon in the address bar), then click Connect again.',
      );
    }
  }, [supported]);

  // Reconnects by itself when MIDI with SysEx was allowed before, without a prompt.
  useEffect(() => {
    if (!supported || !navigator.permissions) return;
    let cancelled = false;
    navigator.permissions
      .query({ name: 'midi', sysex: true } as unknown as PermissionDescriptor)
      .then((status) => {
        if (!cancelled && status.state === 'granted') void connect();
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [supported, connect]);

  // The ports now, and again whenever the pedal is plugged in or out.
  useEffect(() => {
    if (!access) return;
    const read = () => {
      setOutputs([...access.outputs.values()]);
      setInputs([...access.inputs.values()]);
    };
    read();
    access.addEventListener('statechange', read);
    return () => access.removeEventListener('statechange', read);
  }, [access]);

  const choosePort = useCallback((name: string) => {
    setPreferredPort(name);
    store(PORT_KEY, name);
  }, []);

  // ── Which tab sends ──
  const [lockSeq, setLockSeq] = useState(0);
  const stealRef = useRef(false);
  useEffect(() => {
    if (!switching || effectiveLink !== 'connected') return;
    if (!navigator.locks) {
      setRole('switcher');
      return;
    }
    const abort = new AbortController();
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const hold = () => {
      setRole('switcher');
      return held;
    };
    const steal = stealRef.current;
    stealRef.current = false;
    const lost = (err: unknown) => {
      if (abort.signal.aborted) return;
      // Another tab took over: wait in line for it to let go.
      if (err instanceof DOMException && err.name === 'AbortError') setLockSeq((n) => n + 1);
    };
    if (steal) {
      navigator.locks.request(LOCK_NAME, { steal: true }, hold).catch(lost);
    } else {
      navigator.locks
        .request(LOCK_NAME, { ifAvailable: true }, (lock) => {
          if (lock) return hold();
          setRole('other-tab');
          // Wait in line: this tab sends once the other one closes.
          navigator.locks.request(LOCK_NAME, { signal: abort.signal }, hold).catch(lost);
          return undefined;
        })
        .catch(lost);
    }
    return () => {
      abort.abort();
      release();
    };
  }, [switching, effectiveLink, lockSeq]);

  const takeOver = useCallback(() => {
    stealRef.current = true;
    setLockSeq((n) => n + 1);
  }, []);

  // ── Receiving ──
  const pendingRef = useRef<Pending | null>(null);
  const queueRef = useRef<Promise<unknown>>(Promise.resolve());

  const onPayload = useCallback((payload: Uint8Array) => {
    // The pedal sends the whole new patch after a patch change on the pedal itself.
    if (hasKind(payload, KIND.patchDump)) {
      try {
        const info = parsePatchImage(replyBody(payload));
        if (info) {
          setCurrentPatch(info.index);
          setCurrentScene(null);
          setSceneNames(info.sceneNames);
          setNames((prev) => {
            if (!prev || prev.names[info.index] === info.name) return prev;
            const next = [...prev.names];
            next[info.index] = info.name;
            return { names: next, at: prev.at };
          });
        }
      } catch (err) {
        console.warn('[useAmpero] unreadable patch dump:', err);
      }
      return;
    }
    const pending = pendingRef.current;
    if (pending?.accept(payload)) {
      pendingRef.current = null;
      pending.resolve(payload);
    }
  }, []);

  useEffect(() => {
    if (!input || !canSend) return;
    let chunk: { length: number; data: Uint8Array; got: number } | null = null;
    const onMessage = (e: MIDIMessageEvent) => {
      if (!e.data || e.data[0] !== 0xf0) return;
      const frame = parseFrame(e.data);
      if (!frame || frame.cmd !== CMD_DATA) return;
      if (frame.offset === 0 || !chunk || chunk.length !== frame.length) {
        if (frame.offset !== 0) return;
        chunk = { length: frame.length, data: new Uint8Array(frame.length), got: 0 };
      }
      chunk.data.set(frame.payload.subarray(0, Math.max(0, frame.length - frame.offset)), frame.offset);
      chunk.got += frame.payload.length;
      if (chunk.got >= chunk.length) {
        const done = chunk.data;
        chunk = null;
        onPayload(done);
      }
    };
    input.addEventListener('midimessage', onMessage);
    return () => input.removeEventListener('midimessage', onMessage);
  }, [input, canSend, onPayload]);

  /** Sends a query and waits for the reply `accept` recognises. One at a time. */
  const request = useCallback(
    (frame: Uint8Array, accept: (payload: Uint8Array) => boolean, timeoutMs = REQUEST_TIMEOUT_MS) => {
      const run = () =>
        new Promise<Uint8Array>((resolve, reject) => {
          const out = outputRef.current;
          if (!out) {
            reject(new Error('The Ampero isn’t connected to this tab'));
            return;
          }
          const timer = setTimeout(() => {
            if (pendingRef.current?.resolve !== done) return;
            pendingRef.current = null;
            reject(new Error('The Ampero didn’t answer. If it stays silent, switch it off and on (unplugging USB isn’t enough).'));
          }, timeoutMs);
          const done = (payload: Uint8Array) => {
            clearTimeout(timer);
            resolve(payload);
          };
          pendingRef.current = {
            accept,
            resolve: done,
            reject: (err) => {
              clearTimeout(timer);
              reject(err);
            },
          };
          out.send(frame);
        });
      const next = queueRef.current.then(run, run);
      queueRef.current = next.catch(() => {});
      return next;
    },
    [],
  );

  // ── Reading ──
  const readPatches = useCallback(async () => {
    setReadingPatches(true);
    setError(null);
    try {
      let parsed: string[] | null = null;
      await request(
        msgQueryPatchNames(),
        (payload) => {
          try {
            parsed = parsePatchNames(replyBody(payload));
            return true;
          } catch {
            return false;
          }
        },
        NAMES_TIMEOUT_MS,
      );
      if (!parsed) return;
      const next = { names: parsed, at: Date.now() };
      setNames(next);
      store(NAMES_KEY, JSON.stringify(next));
    } catch (err) {
      setError(message(err, 'Reading the patch list failed'));
    } finally {
      setReadingPatches(false);
    }
  }, [request]);

  const sync = useCallback(async () => {
    setError(null);
    try {
      const patch = readU32(replyBody(await request(msgQueryPatch(), (p) => hasKind(p, KIND.loadPatch))));
      if (patch < PATCH_COUNT) setCurrentPatch(patch);
      const scene = replyBody(await request(msgQueryScene(), (p) => hasKind(p, KIND.scene)))[0];
      if (scene < SCENE_COUNT) setCurrentScene(scene);
    } catch (err) {
      setError(message(err, 'Reading the current patch failed'));
    }
  }, [request]);

  // ── Sending ──
  const apply = useCallback((tone: { patch?: number; scene?: number }, opts: { at?: number; forcePatch?: boolean } = {}) => {
    const out = outputRef.current;
    if (!out) return;
    let at = opts.at ?? performance.now();
    try {
      if (tone.patch !== undefined && (opts.forcePatch || tone.patch !== currentPatchRef.current)) {
        out.send(msgLoadPatch(tone.patch), at);
        currentPatchRef.current = tone.patch;
        setCurrentPatch(tone.patch);
        setSceneNames(null);
        at += SCENE_AFTER_PATCH_MS;
      }
      if (tone.scene !== undefined) {
        out.send(msgScene(tone.scene), at);
        setCurrentScene(tone.scene);
      }
    } catch (err) {
      setError(message(err, 'Sending to the Ampero failed'));
    }
  }, []);

  // Names read (or the auto switch flipped) in another tab, e.g. on /ampero.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === NAMES_KEY) setNames(loadNames());
      if (e.key === AUTO_KEY) setAutoState(readJson<boolean>(AUTO_KEY) ?? true);
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const setAuto = useCallback((on: boolean) => {
    setAutoState(on);
    store(AUTO_KEY, JSON.stringify(on));
  }, []);

  return {
    link: effectiveLink,
    role,
    portName: output?.name ?? null,
    ports: outputs.map((o) => o.name ?? '').filter(Boolean),
    error,
    patchNames: names?.names ?? null,
    patchNamesAt: names?.at ?? null,
    readingPatches,
    currentPatch,
    currentScene,
    sceneNames,
    auto,
    setAuto,
    canSend,
    canSwitch,
    connect,
    choosePort,
    takeOver,
    readPatches,
    sync,
    apply,
  };
}

export const AmperoContext = createContext<Ampero | null>(null);

/** The page's Ampero connection, or null on pages without one. */
export function useAmperoContext(): Ampero | null {
  return useContext(AmperoContext);
}

/**
 * The patch names last read from the Ampero in this browser, for pages that only show tones
 * (the stage view) and never open MIDI. Follows a fresh read in another tab.
 */
export function useStoredPatchNames(): string[] | null {
  const [names, setNames] = useState(() => loadNames()?.names ?? null);
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === NAMES_KEY) setNames(loadNames()?.names ?? null);
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);
  return names;
}
