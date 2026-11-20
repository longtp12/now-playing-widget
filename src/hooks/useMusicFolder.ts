import { useCallback, useEffect, useRef, useState } from 'react';
import {
  canPickFolders,
  folderPermission,
  indexFolder,
  loadMusicFolder,
  pickMusicFolder,
  requestFolderAccess,
  type FolderIndex,
  type MusicFolderHandle,
} from '../lib/musicFolder';

export interface MusicFolder {
  /** The browser can open folders (Chrome / Edge). */
  supported: boolean;
  /** The picked folder's name, or null before one is picked. */
  name: string | null;
  /** A folder is picked but this visit hasn't been allowed to read it yet (needs a click). */
  needsAccess: boolean;
  /** Every file in the folder, once it can be read. */
  index: FolderIndex | null;
  error: string | null;
  /** Opens the folder picker. Call from a click. */
  pick: () => Promise<void>;
  /** Allows reading the stored folder again. Call from a click. */
  grant: () => Promise<boolean>;
  /** Reads the folder's file list again (after files were added to it). */
  refresh: () => Promise<FolderIndex | null>;
}

function describe(err: unknown, fallback: string): string | null {
  // Closing the picker isn't an error.
  if (err instanceof DOMException && err.name === 'AbortError') return null;
  return err instanceof Error && err.message ? err.message : fallback;
}

/** The music folder playlist shows play from, remembered across visits. Only the streamer's panel uses it. */
export function useMusicFolder(enabled: boolean): MusicFolder {
  const [handle, setHandle] = useState<MusicFolderHandle | null>(null);
  const [permission, setPermission] = useState<PermissionState | null>(null);
  const [index, setIndex] = useState<FolderIndex | null>(null);
  const [error, setError] = useState<string | null>(null);
  const handleRef = useRef<MusicFolderHandle | null>(null);

  useEffect(() => {
    if (!enabled || !canPickFolders()) return;
    let cancelled = false;
    void (async () => {
      const stored = await loadMusicFolder();
      if (cancelled || !stored) return;
      handleRef.current = stored;
      setHandle(stored);
      setPermission(await folderPermission(stored).catch(() => 'prompt' as const));
    })();
    return () => {
      cancelled = true;
    };
  }, [enabled]);

  const refresh = useCallback(async () => {
    const h = handleRef.current;
    if (!h) return null;
    try {
      const next = await indexFolder(h);
      setIndex(next);
      setError(null);
      return next;
    } catch (err) {
      setIndex(null);
      setError(describe(err, `Couldn't read the music folder “${h.name}”`));
      return null;
    }
  }, []);

  useEffect(() => {
    if (handle && permission === 'granted') void refresh();
    else setIndex(null);
  }, [handle, permission, refresh]);

  const pick = useCallback(async () => {
    setError(null);
    try {
      const h = await pickMusicFolder();
      handleRef.current = h;
      setHandle(h);
      setPermission(await folderPermission(h));
    } catch (err) {
      setError(describe(err, "Couldn't open that folder"));
    }
  }, []);

  const grant = useCallback(async () => {
    const h = handleRef.current;
    if (!h) return false;
    try {
      const ok = await requestFolderAccess(h);
      setPermission(ok ? 'granted' : 'denied');
      if (!ok) setError(`Reading “${h.name}” wasn't allowed. Click Allow when the browser asks.`);
      return ok;
    } catch (err) {
      setError(describe(err, `Couldn't get access to “${h.name}”`));
      return false;
    }
  }, []);

  return {
    supported: canPickFolders(),
    name: handle?.name ?? null,
    needsAccess: handle !== null && permission !== 'granted',
    index,
    error,
    pick,
    grant,
    refresh,
  };
}
