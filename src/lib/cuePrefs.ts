import { DEFAULT_OBS_PORT, type ObsConnection } from './cueSheet';

// Per-browser settings shared by the cue pages (/cue/control, /cue/stage).

const CONN_STORAGE_KEY = 'cueControl.obsConnection';

export const LEAD_IN_STORAGE_KEY = 'cueControl.leadIn';
/** How far before a song's start a jump lands, so the song doesn't start mid-beat. */
export const LEAD_IN_MS = 2_000;
/** How far the rewind and fast-forward buttons move. */
export const NUDGE_MS = 10_000;

export function loadConnection(): ObsConnection {
  try {
    const raw = localStorage.getItem(CONN_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<ObsConnection>;
      return {
        port: typeof parsed.port === 'number' ? parsed.port : DEFAULT_OBS_PORT,
        password: typeof parsed.password === 'string' ? parsed.password : '',
      };
    }
  } catch {
    // Storage blocked or corrupt: fall back to the defaults.
  }
  return { port: DEFAULT_OBS_PORT, password: '' };
}

export function storeConnection(conn: ObsConnection) {
  try {
    localStorage.setItem(CONN_STORAGE_KEY, JSON.stringify(conn));
  } catch {
    // Not remembering it is fine.
  }
}

export function loadFlag(key: string, fallback: boolean): boolean {
  try {
    const value = localStorage.getItem(key);
    return value === null ? fallback : value === 'on';
  } catch {
    return fallback;
  }
}

export function storeFlag(key: string, on: boolean) {
  try {
    localStorage.setItem(key, on ? 'on' : 'off');
  } catch {
    // Not remembering it is fine.
  }
}
