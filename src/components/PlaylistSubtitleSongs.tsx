import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Captions, LoaderCircle, RefreshCw, RotateCcw, X } from 'lucide-react';
import type { MusicFolder } from '../hooks/useMusicFolder';
import { findSubtitleSidecar, type FolderIndex } from '../lib/musicFolder';
import { parseSubtitleFile, songPathKey } from '../lib/subtitles';
import type { Cue } from '../types/cue';
import type { CueSubtitles, SongSubtitles } from '../types/subtitles';
import { GHOST_BUTTON } from './cuePanelUi';
import { MusicFolderPicker } from './CuePlayerPanel';

const ROW_ICON_BUTTON =
  'flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md border border-transparent bg-transparent text-[#888] enabled:hover:text-white disabled:cursor-default disabled:opacity-40';

/** Empty playlist subtitles: the settings a first load starts from. */
const EMPTY_PLAYLIST_SUBTITLES: CueSubtitles = {
  fileName: '',
  offsetMs: 0,
  tracks: [],
  songs: [],
  ignored: [],
  hiddenStyles: {},
};

interface SongRow {
  path: string;
  /** "3. Deep Indigo" */
  label: string;
}

/** Each song file once, in play order. Blanks with no file have no subtitles. */
function songRows(cues: ReadonlyArray<Cue>): SongRow[] {
  const seen = new Set<string>();
  const rows: SongRow[] = [];
  for (const cue of cues) {
    const path = cue.file?.path.trim();
    if (!path || seen.has(songPathKey(path))) continue;
    seen.add(songPathKey(path));
    const name = cue.title || path.split(/[\\/]/).at(-1) || path;
    rows.push({ path, label: `${cue.trackNumber}. ${name}` });
  }
  return rows;
}

/** Reads each song's subtitle file from the music folder. Songs whose file can't be read are reported, not stored. */
async function readSidecars(
  index: FolderIndex,
  paths: string[],
): Promise<{ songs: SongSubtitles[]; failed: string[] }> {
  const songs: SongSubtitles[] = [];
  const failed: string[] = [];
  for (const path of paths) {
    const handle = findSubtitleSidecar(index, path);
    if (!handle) continue;
    try {
      const file = await handle.getFile();
      songs.push({ path, fileName: file.name, events: parseSubtitleFile(file.name, await file.text()) });
    } catch (err) {
      console.error('[PlaylistSubtitleSongs] reading a subtitle file failed:', err);
      failed.push(handle.name);
    }
  }
  return { songs, failed };
}

export interface PlaylistSubtitleSongsProps {
  readonly cues: ReadonlyArray<Cue>;
  readonly folder: MusicFolder;
  readonly connected: boolean;
  /** The subtitles in OBS (a video's when `foreign`), or null when there are none yet. */
  readonly subtitles: CueSubtitles | null;
  /** OBS holds a video's subtitles: nothing is loaded over them without a click. */
  readonly foreign: boolean;
  readonly saveSubtitles: (subtitles: CueSubtitles | null) => Promise<void>;
}

/**
 * The playlist's songs and their subtitle files. A song's subtitles are the `.ass` / `.ssa` /
 * `.srt` / `.vtt` file with the same name next to it in the music folder; new ones are loaded
 * into OBS by themselves as songs are added, unless they were removed here.
 */
export function PlaylistSubtitleSongs({
  cues,
  folder,
  connected,
  subtitles,
  foreign,
  saveSubtitles,
}: PlaylistSubtitleSongsProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const rows = useMemo(() => songRows(cues), [cues]);
  const index = folder.index;
  const allPaths = rows.map((r) => r.path);

  // Loads finish after OBS may have changed (an offset click): always build on the latest.
  const latestRef = useRef(subtitles);
  useEffect(() => {
    latestRef.current = subtitles;
  }, [subtitles]);

  const loaded = useMemo(
    () => new Map((subtitles?.songs ?? []).map((s) => [songPathKey(s.path), s])),
    [subtitles],
  );
  const ignored = useMemo(() => new Set((subtitles?.ignored ?? []).map(songPathKey)), [subtitles]);

  async function load(paths: string[], replace: boolean) {
    if (!index) return;
    setBusy(true);
    setError(null);
    try {
      // A reload also picks up subtitle files added to the folder since it was read.
      const idx = replace ? ((await folder.refresh()) ?? index) : index;
      const { songs, failed } = await readSidecars(idx, replace ? allPaths : paths);
      const base = latestRef.current ?? EMPTY_PLAYLIST_SUBTITLES;
      const fresh = new Set(songs.map((s) => songPathKey(s.path)));
      const kept = replace ? [] : (base.songs ?? []).filter((s) => !fresh.has(songPathKey(s.path)));
      await saveSubtitles({
        ...base,
        tracks: [],
        songs: [...kept, ...songs],
        ignored: replace ? [] : (base.ignored ?? []),
      });
      if (failed.length) setError(`Couldn't read ${failed.join(', ')}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Saving to OBS failed');
    } finally {
      setBusy(false);
    }
  }

  // The effect below starts loads but mustn't rerun when `load` (new every render) changes.
  const loadRef = useRef(load);
  useEffect(() => {
    loadRef.current = load;
  });

  // New songs with a subtitle file: load them by themselves. Each set of songs is tried once,
  // so a file that fails to read isn't retried in a loop.
  const triedRef = useRef('');
  useEffect(() => {
    if (!connected || !index || foreign || busy) return;
    const missing = rows
      .map((r) => r.path)
      .filter((p) => !loaded.has(songPathKey(p)) && !ignored.has(songPathKey(p)) && findSubtitleSidecar(index, p));
    const key = missing.map(songPathKey).join('\n');
    if (!missing.length || triedRef.current === key) return;
    triedRef.current = key;
    void loadRef.current(missing, false);
  }, [connected, index, foreign, busy, rows, loaded, ignored]);

  async function update(next: CueSubtitles) {
    setError(null);
    try {
      await saveSubtitles(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Saving to OBS failed');
    }
  }

  function remove(path: string) {
    if (!subtitles) return;
    const key = songPathKey(path);
    void update({
      ...subtitles,
      songs: (subtitles.songs ?? []).filter((s) => songPathKey(s.path) !== key),
      ignored: [...(subtitles.ignored ?? []), path],
    });
  }

  function restore(path: string) {
    if (!subtitles) return;
    const key = songPathKey(path);
    // Taking it off the ignore list lets the automatic load pick the file up again.
    void update({ ...subtitles, ignored: (subtitles.ignored ?? []).filter((p) => songPathKey(p) !== key) });
  }

  return (
    <div>
      {!index && (
        <div className="mb-3 flex flex-wrap items-center gap-2 text-xs text-[#888]">
          <span>Subtitle files are read from the music folder next to each song.</span>
          <MusicFolderPicker folder={folder} />
        </div>
      )}

      {foreign && (
        <p className="m-0 mb-3 text-[13px] text-amber-400">
          OBS holds a video&apos;s subtitles{subtitles?.fileName ? ` (${subtitles.fileName})` : ''}. Load the songs&apos;
          subtitle files to replace them.
        </p>
      )}

      {rows.length === 0 ? (
        <p className="m-0 text-[13px] text-[#888]">Add songs to the playlist to see their subtitle files.</p>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-1 p-0">
          {rows.map((row) => {
            const key = songPathKey(row.path);
            const song = foreign ? undefined : loaded.get(key);
            const off = !foreign && ignored.has(key);
            const hasFile = index ? findSubtitleSidecar(index, row.path) !== null : null;
            let status: ReactNode;
            if (song) {
              status = (
                <span className="text-[#aaa]">
                  {song.events.length} lines · {song.fileName}
                </span>
              );
            } else if (off) {
              status = <span className="text-[#666]">Removed</span>;
            } else if (hasFile === null) {
              status = <span className="text-[#555]">—</span>;
            } else if (hasFile) {
              status = <span className="text-[#888]">{busy ? 'Loading…' : 'Subtitle file found'}</span>;
            } else {
              status = <span className="text-[#555]">No subtitle file</span>;
            }
            return (
              <li
                key={key}
                className="flex items-center gap-2 rounded-md border border-[#2a2a2a] bg-[#111] py-1 pr-1 pl-2.5 text-[13px]"
              >
                <Captions size={14} className={song ? 'shrink-0 text-white' : 'shrink-0 text-[#444]'} />
                <span className={`min-w-0 flex-1 truncate ${song ? 'text-white' : 'text-[#888]'}`}>{row.label}</span>
                <span className="max-w-[45%] shrink-0 truncate text-xs">{status}</span>
                {song && (
                  <button
                    type="button"
                    disabled={!connected}
                    onClick={() => remove(row.path)}
                    aria-label={`Remove the subtitles of ${row.label}`}
                    title="Don't show subtitles for this song"
                    className={ROW_ICON_BUTTON}
                  >
                    <X size={14} />
                  </button>
                )}
                {off && hasFile !== false && (
                  <button
                    type="button"
                    disabled={!connected}
                    onClick={() => restore(row.path)}
                    aria-label={`Show the subtitles of ${row.label} again`}
                    title="Show subtitles for this song again"
                    className={ROW_ICON_BUTTON}
                  >
                    <RotateCcw size={14} />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={!connected || !index || busy || allPaths.length === 0}
          onClick={() => void load(allPaths, true)}
          className={GHOST_BUTTON}
        >
          {busy ? <LoaderCircle size={14} className="animate-spin" /> : <RefreshCw size={14} />}
          {foreign ? 'Load the songs’ subtitle files' : 'Reload from folder'}
        </button>
        <span className="text-xs text-[#666]">
          Reads every song&apos;s subtitle file again (after you edit one) and brings back removed ones.
        </span>
      </div>
      {error && <p className="mt-2 mb-0 text-xs text-red-400">{error}</p>}
    </div>
  );
}
