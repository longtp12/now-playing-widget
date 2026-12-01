/**
 * The music folder a playlist show plays from. A browser can't open a path on disk, so
 * the streamer picks the folder once (File System Access API, Chrome / Edge); the handle
 * is kept in IndexedDB, so later visits only need to confirm access with one click.
 * Each cue's `file.path` is then found inside that folder.
 */

// The parts of the File System Access API this file uses that TypeScript's DOM lib lacks.
type PermissionMode = { mode: 'read' };
interface DirectoryHandle extends FileSystemDirectoryHandle {
  queryPermission(options: PermissionMode): Promise<PermissionState>;
  values(): AsyncIterableIterator<FileSystemDirectoryHandle | FileSystemFileHandle>;
}
type PickerWindow = Window & {
  showDirectoryPicker?: (options?: { id?: string; mode?: 'read'; startIn?: FileSystemHandle }) => Promise<DirectoryHandle>;
};

const DB_NAME = 'now-playing-widget';
const STORE = 'handles';
const KEY = 'musicFolder';

/** How deep and how many files the folder index reads, so picking a whole drive can't hang the page. */
const MAX_DEPTH = 5;
const MAX_FILES = 20_000;

export function canPickFolders(): boolean {
  return typeof window !== 'undefined' && typeof (window as PickerWindow).showDirectoryPicker === 'function';
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB is unavailable'));
  });
}

async function withStore<T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const req = fn(db.transaction(STORE, mode).objectStore(STORE));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
    });
  } finally {
    db.close();
  }
}

/** The folder picked on an earlier visit, or null. Reading it may first need the folder picked again (`useMusicFolder` grant). */
export async function loadMusicFolder(): Promise<DirectoryHandle | null> {
  try {
    const handle = await withStore<unknown>('readonly', (s) => s.get(KEY));
    return handle instanceof FileSystemDirectoryHandle ? (handle as DirectoryHandle) : null;
  } catch (err) {
    console.error('[musicFolder] reading the stored folder failed:', err);
    return null;
  }
}

/**
 * Opens the folder picker (must run from a click) and remembers the choice. `startIn`
 * opens it at that folder, so picking the same one again is a single click.
 */
export async function pickMusicFolder(startIn?: DirectoryHandle): Promise<DirectoryHandle> {
  const picker = (window as PickerWindow).showDirectoryPicker;
  if (!picker) throw new Error('This browser can’t open a folder. Use Chrome or Edge for the control panel.');
  const handle = await picker({ id: 'music-folder', mode: 'read', ...(startIn ? { startIn } : {}) });
  await withStore('readwrite', (s) => s.put(handle, KEY)).catch((err: unknown) =>
    console.error('[musicFolder] storing the folder failed:', err),
  );
  return handle;
}

export async function folderPermission(handle: DirectoryHandle): Promise<PermissionState> {
  return handle.queryPermission({ mode: 'read' });
}

export type MusicFolderHandle = DirectoryHandle;

/**
 * How names are compared: Unicode-normalized and case-folded. macOS often stores names
 * decomposed (NFD: パ as ハ + ゜) while a typed or saved name is usually composed (NFC);
 * they look the same but compare as different strings.
 */
function nameKey(name: string): string {
  return name.normalize('NFC').toLowerCase();
}

/** Every file in the folder, by `nameKey` of its relative path and of its name. */
export interface FolderIndex {
  name: string;
  byPath: Map<string, FileSystemFileHandle>;
  byName: Map<string, FileSystemFileHandle[]>;
}

export async function indexFolder(handle: DirectoryHandle): Promise<FolderIndex> {
  const index: FolderIndex = { name: handle.name, byPath: new Map(), byName: new Map() };
  async function walk(dir: DirectoryHandle, prefix: string, depth: number) {
    for await (const entry of dir.values()) {
      if (index.byPath.size >= MAX_FILES) return;
      if (entry.name.startsWith('.')) continue;
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.kind === 'file') {
        const file = entry as FileSystemFileHandle;
        index.byPath.set(nameKey(rel), file);
        const key = nameKey(entry.name);
        index.byName.set(key, [...(index.byName.get(key) ?? []), file]);
      } else if (depth < MAX_DEPTH) {
        await walk(entry as DirectoryHandle, rel, depth + 1);
      }
    }
  }
  await walk(handle, '', 0);
  return index;
}

function segments(path: string): string[] {
  return path.trim().replaceAll('\\', '/').split('/').filter(Boolean);
}

/**
 * Finds a cue's file in the folder. New playlists store paths relative to the folder;
 * older ones stored full paths, so those are matched by their trailing folders, then by
 * the file name alone when exactly one file has it.
 */
export function findInFolder(index: FolderIndex, path: string): FileSystemFileHandle | null {
  const parts = segments(path);
  for (let i = 0; i < parts.length; i++) {
    const hit = index.byPath.get(nameKey(parts.slice(i).join('/')));
    if (hit) return hit;
  }
  const byName = parts.length > 0 ? index.byName.get(nameKey(parts[parts.length - 1])) : undefined;
  return byName?.length === 1 ? byName[0] : null;
}

export async function readFromFolder(index: FolderIndex, path: string): Promise<File> {
  const handle = findInFolder(index, path);
  if (!handle) throw new Error(`${segments(path).at(-1) ?? path} isn’t in the music folder “${index.name}”`);
  return handle.getFile();
}

/** Subtitle file types looked for next to a song, in order of preference. */
const SIDECAR_EXTENSIONS = ['ass', 'ssa', 'srt', 'vtt'];

/**
 * The subtitle file next to a song: same folder, same name, a subtitle extension
 * (`01 Intro.flac` → `01 Intro.ass`). Null when the song has none.
 */
export function findSubtitleSidecar(index: FolderIndex, audioPath: string): FileSystemFileHandle | null {
  const parts = segments(audioPath);
  const name = parts.at(-1);
  if (!name) return null;
  const dot = name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  for (const ext of SIDECAR_EXTENSIONS) {
    const hit = findInFolder(index, [...parts.slice(0, -1), `${stem}.${ext}`].join('/'));
    if (hit) return hit;
  }
  return null;
}
