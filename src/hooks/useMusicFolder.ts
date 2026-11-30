import { useCallback, useEffect, useRef, useState } from 'react';
import {
  canPickFolders,
  folderPermission,
  indexFolder,
  loadMusicFolder,
  pickMusicFolder,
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
  /** Waiting for the browser's access prompt or folder picker. */
  busy: boolean;
  /** Every file in the folder, once it can be read. */
  index: FolderIndex | null;
  error: string | null;
  /** Opens the folder picker. Call from a click. */
  pick: () => Promise<void>;
  /**
   * Allows reading the stored folder again. Call from a click: it opens the folder picker
   * at that folder, and picking it grants access.
   */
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
  const [busy, setBusy] = useState(false);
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

  /** Opens the picker (at `startIn` if given) and switches to the chosen folder. */
  const choose = useCallback(async (startIn?: MusicFolderHandle): Promise<boolean> => {
    const h = await pickMusicFolder(startIn);
    handleRef.current = h;
    setHandle(h);
    const state = await folderPermission(h);
    setPermission(state);
    return state === 'granted';
  }, []);

  const pick = useCallback(async () => {
    setError(null);
    setBusy(true);
    try {
      await choose(handleRef.current ?? undefined);
    } catch (err) {
      setError(describe(err, "Couldn't open that folder"));
    } finally {
      setBusy(false);
    }
  }, [choose]);

  const grant = useCallback(async () => {
    const h = handleRef.current;
    if (!h) {
      setError('Choose the music folder first');
      return false;
    }
    setError(null);
    setBusy(true);
    try {
      if ((await folderPermission(h)) === 'granted') {
        setPermission('granted');
        return true;
      }
      // Not requestPermission(): Chrome can accept that request without ever showing its
      // prompt, and the page can't cancel it, so it waits forever. Picking the folder
      // again always grants access, and the picker opens right at it.
      if (await choose(h)) return true;
      setError(`Reading “${h.name}” wasn't allowed. Pick the folder again and allow it.`);
      return false;
    } catch (err) {
      console.warn('[useMusicFolder] getting folder access failed:', err);
      setError(
        err instanceof DOMException && err.name === 'AbortError'
          ? `Access to “${h.name}” is still off. Click Allow access and select the folder.`
          : (describe(err, `Couldn't get access to “${h.name}”`) ?? null),
      );
      return false;
    } finally {
      setBusy(false);
    }
  }, [choose]);

  return {
    supported: canPickFolders(),
    name: handle?.name ?? null,
    needsAccess: handle !== null && permission !== 'granted',
    busy,
    index,
    error,
    pick,
    grant,
    refresh,
  };
}
