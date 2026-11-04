import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Check,
  Copy,
  Download,
  FastForward,
  FileText,
  Film,
  ImageOff,
  LoaderCircle,
  Pause,
  Pencil,
  Play,
  Plug,
  Plus,
  RefreshCw,
  Rewind,
  RotateCcw,
  SkipBack,
  SkipForward,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import {
  CUE_OVERLAYS,
  DEFAULT_OBS_PORT,
  buildOverlayUrl,
  cuesToDraftRows,
  currentCueIndex,
  draftRowsToCues,
  formatCueSheet,
  formatCueTime,
  formatCueTimeExact,
  mergeArtwork,
  newDraftRow,
  parseCueSheet,
  parseCueTime,
  splitArtistTitle,
  type CueDraftRow,
  type CueParseError,
  type ObsConnection,
} from '../lib/cueSheet';
import { VIDEO_FILE_ACCEPT, isVideoFile, readVideoChapters } from '../lib/videoChapters';
import { mediaCursorNow, useObs, type MediaInput, type ObsStatus } from '../hooks/useObs';
import type { Cue, CueShow } from '../types/cue';

// ── Shared styles ─────────────────────────────────────────────────────────────

const PANEL = 'mb-6 rounded-lg border border-[#2a2a2a] bg-[#161616] p-4';
// Shape only — add one text size + color per use.
const FIELD_BASE =
  'box-border min-w-0 rounded-md border border-[#2a2a2a] bg-[#111] px-2.5 py-[7px] outline-none focus:border-white/30 disabled:opacity-40';
const FIELD = `${FIELD_BASE} text-[13px] text-white`;
// Shape only — pair with exactly one color set below.
const BUTTON_BASE =
  'flex cursor-pointer items-center gap-1.5 rounded-md border bg-transparent px-3 py-[7px] text-[13px] font-semibold disabled:cursor-default disabled:opacity-40';
const GHOST_BUTTON = `${BUTTON_BASE} border-white/15 text-[#aaa] enabled:hover:text-white`;
const PRIMARY_BUTTON = `${BUTTON_BASE} border-green-500/40 text-green-400 enabled:hover:bg-green-500/10`;
const DANGER_BUTTON = `${BUTTON_BASE} border-red-500/40 text-red-400 enabled:hover:bg-red-500/10`;
/** A button waiting for its confirming second click. */
const ARMED_BUTTON = `${BUTTON_BASE} border-amber-400/70 text-amber-300`;
// Compact per-song jump button: shape only, pair with one color set.
const JUMP_BASE =
  'flex h-8 min-w-8 shrink-0 cursor-pointer items-center justify-center gap-1 rounded-md border bg-transparent px-2 text-xs font-semibold disabled:cursor-default disabled:opacity-40';
const JUMP_IDLE = `${JUMP_BASE} border-[#2a2a2a] text-[#888] enabled:hover:text-white`;
const JUMP_ARMED = `${JUMP_BASE} border-amber-400/70 text-amber-300`;

function SectionLabel({ children }: { readonly children: ReactNode }) {
  return <div className="mb-2 text-[11px] font-bold tracking-wide text-[#777] uppercase">{children}</div>;
}

// ── Connection status indicator ───────────────────────────────────────────────

const DOT_COLORS: Record<ObsStatus, string> = {
  connected: 'bg-[#22c55e] shadow-[0_0_6px_#22c55e]',
  connecting: 'bg-[#eab308] shadow-[0_0_6px_#eab308]',
  error: 'bg-[#ef4444] shadow-[0_0_6px_#ef4444]',
};

const DOT_LABELS: Record<ObsStatus, string> = {
  connected: 'OBS connected',
  connecting: 'Connecting to OBS…',
  error: 'OBS not connected',
};

function ConnectionDot({ status }: { readonly status: ObsStatus }) {
  return (
    <span className="inline-flex items-center gap-[5px] text-xs text-[#aaa]">
      <span className={`inline-block size-2 rounded-full ${DOT_COLORS[status]}`} />
      {DOT_LABELS[status]}
    </span>
  );
}

// ── Saved connection settings (per browser convenience only) ─────────────────

const CONN_STORAGE_KEY = 'cueControl.obsConnection';

function loadConnection(): ObsConnection {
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

function storeConnection(conn: ObsConnection) {
  try {
    localStorage.setItem(CONN_STORAGE_KEY, JSON.stringify(conn));
  } catch {
    // Not remembering it is fine.
  }
}

// ── Playback preferences (per browser convenience only) ──────────────────────

const LEAD_IN_STORAGE_KEY = 'cueControl.leadIn';
/** How far before a song's start a jump lands, so the song doesn't start mid-beat. */
const LEAD_IN_MS = 2_000;
/** How long a first click stays armed, waiting for the confirming second click. */
const CONFIRM_MS = 3_000;
const NUDGE_MS = 10_000;

function loadLeadIn(): boolean {
  try {
    return localStorage.getItem(LEAD_IN_STORAGE_KEY) !== 'off';
  } catch {
    return true;
  }
}

function storeLeadIn(on: boolean) {
  try {
    localStorage.setItem(LEAD_IN_STORAGE_KEY, on ? 'on' : 'off');
  } catch {
    // Not remembering it is fine.
  }
}

/**
 * Two-click confirmation for actions the audience would notice: the first click arms
 * the action (keyed so only one is armed at a time), a second click within
 * `CONFIRM_MS` runs it.
 */
function useConfirm() {
  const [armed, setArmed] = useState<string | null>(null);
  useEffect(() => {
    if (!armed) return;
    const id = setTimeout(() => setArmed(null), CONFIRM_MS);
    return () => clearTimeout(id);
  }, [armed]);
  function confirm(key: string, run: () => void) {
    if (armed === key) {
      setArmed(null);
      run();
    } else {
      setArmed(key);
    }
  }
  return { armed, confirm };
}

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

/** Ticks once per `ms` while `active`, to keep live time readouts moving. */
function useTicker(active: boolean, ms: number) {
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => setTick((n) => n + 1), ms);
    return () => clearInterval(id);
  }, [active, ms]);
}

// ── Artwork cell ──────────────────────────────────────────────────────────────

function ArtworkInput({
  cue,
  disabled,
  onSave,
}: {
  readonly cue: Cue;
  readonly disabled: boolean;
  readonly onSave: (artUrl: string | null) => void;
}) {
  const [draft, setDraft] = useState(cue.artUrl ?? '');
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  // Follow saves made elsewhere (another panel, a re-upload) when not mid-edit.
  const [lastSaved, setLastSaved] = useState(cue.artUrl);
  if (cue.artUrl !== lastSaved) {
    setLastSaved(cue.artUrl);
    setDraft(cue.artUrl ?? '');
  }

  const trimmed = draft.trim();
  const invalid = trimmed !== '' && !isHttpUrl(trimmed);
  const preview = trimmed && !invalid ? trimmed : null;

  function commit() {
    if (invalid) return;
    const next = trimmed || null;
    if (next !== cue.artUrl) onSave(next);
  }

  return (
    <div className="flex min-w-0 flex-1 items-center gap-2">
      <div className="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-md bg-white/[0.06] text-[#666]">
        {preview && failedUrl !== preview ? (
          <img
            src={preview}
            alt=""
            className="block size-full object-cover"
            onError={() => setFailedUrl(preview)}
          />
        ) : preview ? (
          <ImageOff size={14} className="text-red-400" aria-label="Image failed to load" />
        ) : null}
      </div>
      <input
        value={draft}
        disabled={disabled}
        placeholder="https://… artwork URL"
        aria-label={`Artwork URL for ${cue.title}`}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
        }}
        className={`${FIELD_BASE} w-full text-[13px] ${invalid ? 'text-red-400' : 'text-white'}`}
      />
    </div>
  );
}

// ── Cue sheet editor ──────────────────────────────────────────────────────────

/** Where the rows being edited came from: an uploaded cue sheet, a video's chapters, or the live show. */
type DraftOrigin = 'file' | 'video' | 'live';

interface CueDraft {
  origin: DraftOrigin;
  /** File name, or "Current cue sheet" when editing the live show. */
  label: string;
  /** Show name saved with the cues. */
  name: string;
  rows: CueDraftRow[];
  /** Lines the cue sheet parser couldn't read. */
  skipped: CueParseError[];
  /** Length of the imported video, when known. */
  videoDurationMs: number | null;
}

// Mobile: time | artist | remove, with the title under the artist. From sm up: one line.
const EDITOR_GRID =
  'grid grid-cols-[84px_minmax(0,1fr)_32px] gap-x-2 sm:grid-cols-[96px_minmax(0,1fr)_minmax(0,1fr)_32px]';

function CueSheetEditor({
  rows,
  durationMs,
  onChange,
}: {
  readonly rows: CueDraftRow[];
  readonly durationMs: number | null;
  readonly onChange: (rows: CueDraftRow[]) => void;
}) {
  const { problems } = draftRowsToCues(rows);
  const [addedRowId, setAddedRowId] = useState<string | null>(null);
  useEffect(() => {
    if (addedRowId) document.getElementById(`cue-time-${addedRowId}`)?.focus();
  }, [addedRowId]);

  function update(id: string, fields: Partial<CueDraftRow>) {
    onChange(rows.map((row) => (row.id === id ? { ...row, ...fields } : row)));
  }

  function addRow() {
    const row = newDraftRow();
    onChange([...rows, row]);
    setAddedRowId(row.id);
  }

  return (
    <div>
      {/* px matches a row's p-2 plus its 1px border, so the labels line up with the inputs. */}
      <div className={`${EDITOR_GRID} mb-1 hidden px-[9px] text-[11px] font-semibold text-[#666] sm:grid`}>
        <span>Time</span>
        <span>Artist</span>
        <span>Title</span>
      </div>
      <ol className="m-0 mb-3 flex max-h-[420px] list-none flex-col gap-1.5 overflow-y-auto p-0">
        {rows.map((row, i) => {
          const problem = problems.get(row.id);
          const startMs = parseCueTime(row.time);
          const badTime = row.time.trim() !== '' && startMs === null;
          const afterEnd = startMs !== null && durationMs !== null && startMs >= durationMs;
          return (
            <li key={row.id} className={`${EDITOR_GRID} gap-y-1.5 rounded-md border border-[#2a2a2a] bg-[#1e1e1e] p-2`}>
              <input
                id={`cue-time-${row.id}`}
                value={row.time}
                onChange={(e) => update(row.id, { time: e.target.value })}
                placeholder="m:ss"
                aria-label={`Start time, row ${i + 1}`}
                className={`${FIELD_BASE} col-start-1 row-start-1 w-full font-mono text-[13px] ${badTime ? 'text-red-400' : 'text-white'}`}
              />
              <input
                value={row.artist}
                onChange={(e) => update(row.id, { artist: e.target.value })}
                placeholder="Artist"
                aria-label={`Artist, row ${i + 1}`}
                className={`${FIELD} col-start-2 row-start-1 w-full`}
              />
              <input
                value={row.title}
                onChange={(e) => update(row.id, { title: e.target.value })}
                placeholder="Title"
                aria-label={`Title, row ${i + 1}`}
                className={`${FIELD} col-start-2 row-start-2 w-full sm:col-start-3 sm:row-start-1`}
              />
              <button
                type="button"
                onClick={() => onChange(rows.filter((r) => r.id !== row.id))}
                aria-label={`Remove row ${i + 1}`}
                title="Remove"
                className="col-start-3 row-start-1 flex size-8 cursor-pointer items-center justify-center rounded-md border border-transparent bg-transparent text-[#888] hover:border-red-500/40 hover:text-red-400 sm:col-start-4"
              >
                <Trash2 size={14} />
              </button>
              {problem && <p className="col-span-full m-0 text-xs text-red-400">{problem}</p>}
              {!problem && afterEnd && (
                <p className="col-span-full m-0 text-xs text-amber-400">
                  Starts after the video ends ({formatCueTime(durationMs)})
                </p>
              )}
            </li>
          );
        })}
      </ol>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <button type="button" onClick={addRow} className={GHOST_BUTTON}>
          <Plus size={14} />
          Add song
        </button>
        <p className="m-0 text-xs text-[#666]">
          Times like <code>3:12</code>, <code>1:02:45</code> or <code>3:12.500</code>. Songs are saved in time order.
        </p>
      </div>
    </div>
  );
}

// ── Control panel ─────────────────────────────────────────────────────────────

const VIDEO_TIP =
  'Add a chapter marker at the start of each song, named "Artist - Title", in your video editor and export with chapters. Or use a cue sheet.';

function stripExtension(fileName: string): string {
  return fileName.replace(/\.[^.]+$/, '');
}

/** Saves the cues as a `.cue` file, artwork URLs included, via a temporary download link. */
function downloadCueSheet(name: string, cues: Cue[]) {
  const url = URL.createObjectURL(new Blob([formatCueSheet(name, cues)], { type: 'text/plain' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `${name.trim().replace(/[\\/:*?"<>|]+/g, '-') || 'cue-sheet'}.cue`;
  link.click();
  URL.revokeObjectURL(url);
}

export function CueControl() {
  const [conn, setConn] = useState<ObsConnection>(loadConnection);
  const [portDraft, setPortDraft] = useState(String(conn.port));
  const [passwordDraft, setPasswordDraft] = useState(conn.password);
  const {
    status,
    error,
    mediaError,
    media,
    show,
    showLoaded,
    saveShow,
    listMediaInputs,
    mediaAction,
    seekMedia,
    nudgeMedia,
  } = useObs(conn);
  const connected = status === 'connected';

  const [saveError, setSaveError] = useState<string | null>(null);
  const save = useCallback(
    async (next: CueShow | null): Promise<boolean> => {
      setSaveError(null);
      try {
        await saveShow(next);
        return true;
      } catch (err) {
        setSaveError(err instanceof Error ? err.message : 'Saving to OBS failed');
        return false;
      }
    },
    [saveShow],
  );

  function applyConnection() {
    const port = Number(portDraft);
    const next = {
      port: Number.isInteger(port) && port > 0 && port < 65536 ? port : DEFAULT_OBS_PORT,
      password: passwordDraft,
    };
    setPortDraft(String(next.port));
    storeConnection(next);
    setConn(next);
  }

  // ── Video source picker ──
  const [inputs, setInputs] = useState<MediaInput[]>([]);
  const refreshInputs = useCallback(async () => {
    try {
      setInputs(await listMediaInputs());
    } catch (err) {
      console.error('[CueControl] listing OBS inputs failed:', err);
    }
  }, [listMediaInputs]);
  useEffect(() => {
    if (connected) void refreshInputs();
  }, [connected, refreshInputs]);

  const sourceName = show?.sourceName ?? '';
  const sourceMissing = sourceName !== '' && inputs.length > 0 && !inputs.some((i) => i.name === sourceName);

  function chooseSource(name: string) {
    void save({ name: show?.name ?? '', cues: show?.cues ?? [], sourceName: name });
  }

  // ── Cue sheet import + editing ──
  const cueFileRef = useRef<HTMLInputElement>(null);
  const videoFileRef = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<CueDraft | null>(null);
  const [dragging, setDragging] = useState(false);
  const [readingFile, setReadingFile] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);

  async function readFile(file: File) {
    setImportError(null);
    if (!isVideoFile(file)) {
      const parsed = parseCueSheet(await file.text());
      setDraft({
        origin: 'file',
        label: file.name,
        name: parsed.name || stripExtension(file.name),
        rows: cuesToDraftRows(parsed.cues),
        skipped: parsed.errors,
        videoDurationMs: null,
      });
      return;
    }
    setReadingFile(file.name);
    try {
      const { chapters, durationMs } = await readVideoChapters(file);
      if (chapters.length === 0) {
        setImportError(`${file.name} has no chapter markers. ${VIDEO_TIP}`);
        return;
      }
      setDraft({
        origin: 'video',
        label: file.name,
        name: stripExtension(file.name),
        rows: chapters.map((c) => newDraftRow({ time: formatCueTimeExact(c.startMs), ...splitArtistTitle(c.title) })),
        skipped: [],
        videoDurationMs: durationMs,
      });
    } catch (err) {
      console.error('[CueControl] reading video chapters failed:', err);
      setImportError(`Couldn't read ${file.name} as a video.`);
    } finally {
      setReadingFile(null);
    }
  }

  function editLiveShow() {
    if (!show) return;
    setImportError(null);
    setDraft({
      origin: 'live',
      label: 'Current cue sheet',
      name: show.name,
      rows: cuesToDraftRows(show.cues),
      skipped: [],
      videoDurationMs: null,
    });
  }

  const draftResult = draft ? draftRowsToCues(draft.rows) : null;

  function saveDraft() {
    if (!draft || !draftResult) return;
    void save({ name: draft.name, sourceName, cues: mergeArtwork(draftResult.cues, show?.cues ?? []) }).then((ok) => {
      if (ok) setDraft(null);
    });
  }

  function clearShow() {
    if (!show || !window.confirm('Remove the cue sheet from OBS? The overlays go blank right away.')) return;
    void save({ name: '', sourceName, cues: [] });
  }

  function saveArtwork(trackNumber: number, artUrl: string | null) {
    if (!show) return;
    void save({ ...show, cues: show.cues.map((c) => (c.trackNumber === trackNumber ? { ...c, artUrl } : c)) });
  }

  // ── Live position ──
  useTicker(media?.state === 'playing', 250);
  const cues = show?.cues ?? [];
  const cursor = media ? mediaCursorNow(media) : null;
  const currentIndex = media && media.state !== 'stopped' && cursor !== null ? currentCueIndex(cues, cursor) : -1;
  const nextCue = cursor !== null && media?.state !== 'stopped' ? cues[currentIndex + 1] : undefined;
  const mediaLabel = !media
    ? mediaError ?? (sourceName ? 'Waiting for OBS…' : 'Pick the video source above')
    : media.state === 'stopped'
      ? 'Stopped'
      : `${media.state === 'playing' ? 'Playing' : 'Paused'} · ${formatCueTime(cursor ?? 0)}${
          media.durationMs ? ` / ${formatCueTime(media.durationMs)}` : ''
        }`;

  // ── Playback control ──
  const { armed, confirm } = useConfirm();
  const [leadIn, setLeadIn] = useState(loadLeadIn);
  const leadInMs = leadIn ? LEAD_IN_MS : 0;
  const [playbackError, setPlaybackError] = useState<string | null>(null);
  const canControl = connected && media !== null;

  function runPlayback(command: () => Promise<void>) {
    setPlaybackError(null);
    command().catch((err: unknown) => {
      setPlaybackError(err instanceof Error ? err.message : 'OBS rejected the command');
    });
  }

  function jumpTo(index: number) {
    const cue = cues[index];
    if (cue) runPlayback(() => seekMedia(Math.max(0, cue.startMs - leadInMs)));
  }

  // Counts a song as current from its lead-in, so pressing Next again after a jump
  // moves on instead of landing on the same song.
  const songIndex =
    media && media.state !== 'stopped' && cursor !== null ? currentCueIndex(cues, cursor + leadInMs + 250) : -1;

  function togglePlay() {
    if (!media) return;
    if (media.state === 'playing') runPlayback(() => mediaAction('pause'));
    else runPlayback(() => mediaAction(media.state === 'stopped' ? 'restart' : 'play'));
  }

  // ── Overlay URLs ──
  const [copied, setCopied] = useState<string | null>(null);
  async function copy(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(url);
      setTimeout(() => setCopied((cur) => (cur === url ? null : cur)), 1500);
    } catch {
      // Clipboard blocked: the URL is still selectable in the field.
    }
  }

  return (
    <div className="min-h-screen bg-[#111] px-4 py-6 text-white sm:p-7">
      <style>{`html, body { width: 100%; height: 100%; }`}</style>
      <div className="mx-auto max-w-[880px]">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <h1 className="m-0 text-lg font-bold">Cue mode{show?.name ? ` · ${show.name}` : ''}</h1>
          <ConnectionDot status={status} />
        </div>

        {/* ── OBS connection ── */}
        <section className={PANEL}>
          <SectionLabel>OBS connection</SectionLabel>
          <form
            className="flex flex-wrap items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              applyConnection();
            }}
          >
            <input
              value={portDraft}
              onChange={(e) => setPortDraft(e.target.value)}
              inputMode="numeric"
              aria-label="OBS WebSocket port"
              placeholder="4455"
              className={`${FIELD} w-[90px]`}
            />
            <input
              type="password"
              value={passwordDraft}
              onChange={(e) => setPasswordDraft(e.target.value)}
              aria-label="OBS WebSocket password"
              placeholder="WebSocket password (if set)"
              autoComplete="off"
              className={`${FIELD} min-w-[180px] flex-1`}
            />
            <button type="submit" className={GHOST_BUTTON}>
              <Plug size={14} />
              Connect
            </button>
          </form>
          {error && <p className="mt-2 text-xs text-red-400">{error}</p>}
          <p className="mt-2 text-xs text-[#888]">
            In OBS: Tools → WebSocket Server Settings → Enable WebSocket server. The port and password are only
            remembered in this browser.
          </p>

          <div className="mt-4 flex flex-wrap items-center gap-2">
            <select
              value={sourceName}
              disabled={!connected}
              onChange={(e) => chooseSource(e.target.value)}
              aria-label="Show video source"
              className={`${FIELD} min-w-[220px] flex-1`}
            >
              <option value="">Pick the show video source…</option>
              {sourceMissing && <option value={sourceName}>{sourceName} (not found)</option>}
              {inputs.map((input) => (
                <option key={input.name} value={input.name}>
                  {input.name} {input.kind === 'vlc_source' ? '(VLC Video Source)' : '(Media Source)'}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={!connected}
              onClick={() => void refreshInputs()}
              className={GHOST_BUTTON}
              aria-label="Refresh OBS sources"
              title="Refresh sources"
            >
              <RefreshCw size={14} />
            </button>
          </div>
          {connected && inputs.length === 0 && (
            <p className="mt-2 text-xs text-[#888]">
              No Media Source or VLC Video Source in this scene collection. Add the show video in OBS as a Media
              Source, then refresh. Window or display capture has no playback time, so it can&apos;t drive cue mode.
            </p>
          )}
          <p
            className={`mt-3 text-[13px] font-semibold ${media?.state === 'playing' ? 'text-[#22c55e]' : 'text-[#aaa]'}`}
          >
            {mediaLabel}
          </p>
        </section>

        {/* ── Playback ── */}
        {connected && sourceName && (
          <section className={PANEL}>
            <div className="flex flex-wrap items-center justify-between gap-x-3">
              <SectionLabel>Playback</SectionLabel>
              <label className="mb-2 flex cursor-pointer items-center gap-1.5 text-xs text-[#aaa]">
                <input
                  type="checkbox"
                  checked={leadIn}
                  onChange={(e) => {
                    setLeadIn(e.target.checked);
                    storeLeadIn(e.target.checked);
                  }}
                  className="accent-green-500"
                />
                Jump {LEAD_IN_MS / 1000} s before the song
              </label>
            </div>
            <p className="m-0 mb-3 text-[13px] text-[#aaa]">
              {currentIndex >= 0
                ? `Song ${currentIndex + 1} of ${cues.length}: ${cues[currentIndex].title}`
                : cues.length > 0
                  ? 'Before the first song'
                  : 'No cue sheet loaded'}
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={!canControl || songIndex <= 0}
                onClick={() => confirm('prev', () => jumpTo(songIndex - 1))}
                className={armed === 'prev' ? ARMED_BUTTON : GHOST_BUTTON}
              >
                <SkipBack size={14} />
                {armed === 'prev' ? 'Confirm' : 'Previous'}
              </button>
              <button
                type="button"
                disabled={!canControl || songIndex < 0}
                onClick={() => confirm('restart-song', () => jumpTo(songIndex))}
                className={armed === 'restart-song' ? ARMED_BUTTON : GHOST_BUTTON}
              >
                <RotateCcw size={14} />
                {armed === 'restart-song' ? 'Confirm' : 'Song start'}
              </button>
              <button
                type="button"
                disabled={!canControl}
                onClick={togglePlay}
                className={GHOST_BUTTON}
                aria-label={media?.state === 'playing' ? 'Pause' : 'Play'}
              >
                {media?.state === 'playing' ? <Pause size={14} /> : <Play size={14} />}
                {media?.state === 'playing' ? 'Pause' : 'Play'}
              </button>
              <button
                type="button"
                disabled={!canControl || songIndex >= cues.length - 1}
                onClick={() => confirm('next', () => jumpTo(songIndex + 1))}
                className={armed === 'next' ? ARMED_BUTTON : GHOST_BUTTON}
              >
                <SkipForward size={14} />
                {armed === 'next' ? 'Confirm' : 'Next'}
              </button>
              <button
                type="button"
                disabled={!canControl || media?.state === 'stopped'}
                onClick={() => runPlayback(() => nudgeMedia(-NUDGE_MS))}
                className={GHOST_BUTTON}
                aria-label="Back 10 seconds"
                title="Back 10 seconds"
              >
                <Rewind size={14} />
                10s
              </button>
              <button
                type="button"
                disabled={!canControl || media?.state === 'stopped'}
                onClick={() => runPlayback(() => nudgeMedia(NUDGE_MS))}
                className={GHOST_BUTTON}
                aria-label="Forward 10 seconds"
                title="Forward 10 seconds"
              >
                <FastForward size={14} />
                10s
              </button>
              <button
                type="button"
                disabled={!canControl || media?.state === 'stopped'}
                onClick={() => confirm('stop', () => runPlayback(() => mediaAction('stop')))}
                className={armed === 'stop' ? ARMED_BUTTON : DANGER_BUTTON}
              >
                <Square size={14} />
                {armed === 'stop' ? 'Confirm' : 'Stop'}
              </button>
            </div>
            <p className={`mt-2 mb-0 text-xs ${armed ? 'text-amber-300' : 'text-[#666]'}`}>
              {armed
                ? 'Click again to confirm. The video changes live on stream.'
                : 'Jumps and Stop need a second click to confirm.'}
            </p>
            {playbackError && <p className="mt-2 mb-0 text-xs text-red-400">{playbackError}</p>}
          </section>
        )}

        {/* ── Cue sheet ── */}
        <section className={PANEL}>
          <SectionLabel>Cue sheet</SectionLabel>
          {!draft ? (
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragging(false);
                const file = e.dataTransfer.files[0];
                if (file && !readingFile) void readFile(file);
              }}
              className={`flex flex-col items-center gap-2 rounded-lg border border-dashed px-4 py-6 text-center ${
                dragging ? 'border-white/40 bg-white/[0.04]' : 'border-[#2a2a2a] bg-transparent'
              }`}
            >
              {readingFile ? (
                <p className="m-0 flex items-center gap-2 text-[13px] text-[#aaa]">
                  <LoaderCircle size={15} className="animate-spin" />
                  Reading chapters from {readingFile}…
                </p>
              ) : (
                <>
                  <p className="m-0 text-[13px] text-[#aaa]">
                    Drop a cue sheet, or the show video to use its chapter markers
                  </p>
                  <div className="flex flex-wrap justify-center gap-2">
                    <button type="button" onClick={() => cueFileRef.current?.click()} className={GHOST_BUTTON}>
                      <FileText size={14} />
                      Cue sheet
                    </button>
                    <button type="button" onClick={() => videoFileRef.current?.click()} className={GHOST_BUTTON}>
                      <Film size={14} />
                      Video chapters
                    </button>
                  </div>
                </>
              )}
              {[
                { ref: cueFileRef, accept: '.cue,.txt,text/plain' },
                { ref: videoFileRef, accept: VIDEO_FILE_ACCEPT },
              ].map(({ ref, accept }) => (
                <input
                  key={accept}
                  ref={ref}
                  type="file"
                  accept={accept}
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) void readFile(file);
                    e.target.value = '';
                  }}
                />
              ))}
              <p className="m-0 text-xs text-[#666]">
                Standard CUE (<code>TRACK</code> / <code>TITLE</code> / <code>PERFORMER</code> /{' '}
                <code>INDEX 01 mm:ss:ff</code>), one <code>mm:ss Artist - Title</code> per line, or an MP4 / MOV /
                MKV / WebM with chapters. Only the video&apos;s chapter list is read; the file stays on this computer.
              </p>
            </div>
          ) : (
            <div>
              <p className="m-0 mb-2 text-[13px] text-[#aaa]">
                <strong className="text-white">{draft.label}</strong> · {draft.rows.length}{' '}
                {draft.rows.length === 1 ? 'song' : 'songs'}
                {draft.skipped.length > 0 && (
                  <span className="text-amber-400">
                    {' '}
                    · {draft.skipped.length} {draft.skipped.length === 1 ? 'line' : 'lines'} skipped
                  </span>
                )}
              </p>
              {draft.skipped.length > 0 && (
                <ul className="m-0 mb-3 list-none rounded-md border border-amber-500/30 bg-amber-500/[0.06] p-2.5 text-xs">
                  {draft.skipped.map((err) => (
                    <li key={`${err.line}-${err.reason}`} className="py-0.5 text-amber-300">
                      Line {err.line}: {err.reason}
                      <span className="ml-2 font-mono text-[#888]">{err.text}</span>
                    </li>
                  ))}
                </ul>
              )}
              <CueSheetEditor
                rows={draft.rows}
                durationMs={draft.videoDurationMs ?? media?.durationMs ?? null}
                onChange={(rows) => setDraft({ ...draft, rows })}
              />
              <p className="m-0 mb-3 text-xs text-[#888]">
                {draft.origin === 'live'
                  ? 'Saving updates the overlays immediately.'
                  : 'Using this replaces the current cue sheet, and the overlays switch to it immediately. Artwork URLs are kept for songs that are still in the list.'}
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={!connected || !draftResult || draftResult.problems.size > 0 || draftResult.cues.length === 0}
                  onClick={saveDraft}
                  className={PRIMARY_BUTTON}
                >
                  <Check size={14} />
                  {draft.origin === 'live' ? 'Save changes' : 'Use this cue sheet'}
                </button>
                <button type="button" onClick={() => setDraft(null)} className={GHOST_BUTTON}>
                  <X size={14} />
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={!draftResult || draftResult.problems.size > 0 || draftResult.cues.length === 0}
                  onClick={() => draftResult && downloadCueSheet(draft.name, draftResult.cues)}
                  className={`${GHOST_BUTTON} sm:ml-auto`}
                  title="Download these cues as a .cue file without saving them to OBS"
                >
                  <Download size={14} />
                  Export .cue
                </button>
              </div>
            </div>
          )}
          {importError && <p className="mt-2 text-xs text-red-400">{importError}</p>}
          {saveError && <p className="mt-2 text-xs text-red-400">{saveError}</p>}
        </section>

        {/* ── Songs + artwork ── */}
        {showLoaded && cues.length > 0 && (
          <section className={PANEL}>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-3">
              <SectionLabel>Songs · {cues.length}</SectionLabel>
              <div className="flex flex-wrap gap-2">
                <button type="button" disabled={draft !== null} onClick={editLiveShow} className={GHOST_BUTTON}>
                  <Pencil size={14} />
                  Edit
                </button>
                <button
                  type="button"
                  onClick={() => show && downloadCueSheet(show.name, show.cues)}
                  className={GHOST_BUTTON}
                  title="Download the cue sheet, with artwork URLs, as a .cue file"
                >
                  <Download size={14} />
                  Export
                </button>
                <button
                  type="button"
                  disabled={!connected || draft !== null}
                  onClick={clearShow}
                  className={DANGER_BUTTON}
                >
                  <Trash2 size={14} />
                  Clear
                </button>
              </div>
            </div>
            {draft && (
              <p className="m-0 mb-2 text-xs text-amber-400">
                Finish editing the cue sheet first: artwork is locked until you save or cancel.
              </p>
            )}
            <p className="m-0 mb-3 text-xs text-[#888]">
              Paste an image URL per song; it saves when you leave the field. Images load from the internet during
              the show. Hosts that block cross-origin requests still show the art, but the card glow falls back to
              blue.
            </p>
            <ol className="m-0 flex list-none flex-col gap-1.5 p-0">
              {cues.map((cue, i) => {
                const isCurrent = i === currentIndex;
                return (
                  <li
                    key={cue.trackNumber}
                    className={`flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md border px-2.5 py-2 ${
                      isCurrent ? 'border-green-500/40 bg-green-500/[0.06]' : 'border-[#2a2a2a] bg-[#1e1e1e]'
                    }`}
                  >
                    <button
                      type="button"
                      disabled={!canControl}
                      onClick={() => confirm(`jump-${cue.trackNumber}`, () => jumpTo(i))}
                      aria-label={`Jump to ${cue.title}`}
                      title={leadIn ? `Jump to ${LEAD_IN_MS / 1000} s before this song` : 'Jump to this song'}
                      className={armed === `jump-${cue.trackNumber}` ? JUMP_ARMED : JUMP_IDLE}
                    >
                      <Play size={14} />
                      {armed === `jump-${cue.trackNumber}` && 'Jump?'}
                    </button>
                    <span className="w-6 shrink-0 text-xs text-[#666]">{cue.trackNumber}</span>
                    <span className="w-14 shrink-0 font-mono text-xs text-[#888]">{formatCueTime(cue.startMs)}</span>
                    <div className="flex min-w-[160px] flex-1 flex-col">
                      <span className="truncate text-[13px] font-semibold text-white">{cue.title}</span>
                      <span className="truncate text-xs text-[#aaa]">{cue.artist || '—'}</span>
                      {isCurrent && nextCue && cursor !== null && (
                        <span className="text-[11px] text-green-400">
                          Now playing · next in {formatCueTime(nextCue.startMs - cursor)}
                        </span>
                      )}
                      {isCurrent && !nextCue && <span className="text-[11px] text-green-400">Now playing · last song</span>}
                    </div>
                    <div className="flex w-full min-w-0 sm:w-auto sm:flex-[1.3]">
                      <ArtworkInput
                        cue={cue}
                        disabled={!connected || draft !== null}
                        onSave={(artUrl) => saveArtwork(cue.trackNumber, artUrl)}
                      />
                    </div>
                  </li>
                );
              })}
            </ol>
          </section>
        )}

        {/* ── OBS browser-source URLs ── */}
        <section className={PANEL}>
          <SectionLabel>OBS browser source URLs</SectionLabel>
          <div className="flex flex-col gap-2">
            {CUE_OVERLAYS.map(({ label, path }) => {
              const url = buildOverlayUrl(window.location.origin, path, conn);
              return (
                <div key={label} className="flex items-center gap-2">
                  <span className="w-[84px] shrink-0 text-xs text-[#888]">{label}</span>
                  <input
                    readOnly
                    value={url}
                    onFocus={(e) => e.currentTarget.select()}
                    aria-label={`${label} overlay URL`}
                    className={`${FIELD_BASE} flex-1 text-xs text-[#aaa]`}
                  />
                  <button
                    type="button"
                    onClick={() => void copy(url)}
                    aria-label={`Copy ${label} URL`}
                    title="Copy"
                    className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md border border-[#2a2a2a] bg-[#111] text-[#888] hover:text-white"
                  >
                    {copied === url ? <Check size={14} className="text-[#22c55e]" /> : <Copy size={14} />}
                  </button>
                </div>
              );
            })}
          </div>
          <p className="mt-2 text-xs text-[#888]">
            The OBS port and password ride after the <code>#</code>, which browsers never send to the website, so
            they stay on this machine. Add <code>&amp;style=compact</code> or <code>&amp;style=overlay</code> before
            the <code>#</code> for the other Now Playing looks.
          </p>
        </section>
      </div>
    </div>
  );
}
