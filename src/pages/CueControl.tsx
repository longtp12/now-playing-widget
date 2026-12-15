import { useCallback, useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from 'react';
import {
  Check,
  ChevronDown,
  Download,
  EyeOff,
  FastForward,
  FileSpreadsheet,
  FileText,
  GripVertical,
  Film,
  ImageOff,
  Link,
  ListChecks,
  Hourglass,
  ListMusic,
  LoaderCircle,
  Pause,
  Pencil,
  Play,
  Plug,
  Plus,
  RefreshCw,
  Rewind,
  RotateCcw,
  Rows3,
  SkipBack,
  SkipForward,
  Square,
  Timer,
  Trash2,
  UserPen,
  UserPlus,
  Users,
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
  formatCueSheetCsv,
  formatCueTime,
  formatCueTimeExact,
  formatLineupCsv,
  lineupProblem,
  mergeArtwork,
  cleanRoles,
  collectRoleOptions,
  moveCueRow,
  newDraftRow,
  isPlaylistShow,
  playlistRowsToCues,
  DEFAULT_TRANSITION,
  describeTransition,
  withPlaylistTimes,
  isBreakCue,
  splitArtistTitle,
  parseCueSheet,
  parseCueLabel,
  parseCueTime,
  songNumbers,
  withPreviousRoles,
  withPreviousScenes,
  type CueDraftRow,
  type CueParseError,
  type ObsConnection,
} from '../lib/cueSheet';
import {
  MEDIA_FILE_ACCEPT,
  VIDEO_FILE_ACCEPT,
  isAudioFile,
  isMediaFile,
  isVideoFile,
  readMediaInfo,
  readVideoChapters,
} from '../lib/videoChapters';
import {
  ROOM_DURATIONS_HOURS,
  buildInviteUrl,
  readRoomFromHash,
  type CueActivity,
} from '../lib/cueRemote';
import { supabaseConfigured } from '../lib/supabaseClient';
import {
  mediaCursorNow,
  useObs,
  type CueSource,
  type MediaInput,
  type ObsStatus,
} from '../hooks/useObs';
import { useCueRoomHost, type UseCueRoomHostResult } from '../hooks/useCueRoomHost';
import { useCueRoomClient } from '../hooks/useCueRoomClient';
import { useGuestObsScenes, type GuestObsScenes } from '../hooks/useGuestObsScenes';
import { GuestObsSection } from '../components/GuestObsSection';
import { GuestSubtitlesSection } from '../components/GuestSubtitlesSection';
import type { Cue, CuePlayer, CueShow, CueShowKind, CueTransition } from '../types/cue';
import { effectiveTransition } from '../lib/playlistPlayer';
import type { PlaylistPlayer, PlaylistWait } from '../hooks/usePlaylistPlayer';
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { CueSubtitlesSection } from '../components/CueSubtitlesSection';
import { CueLineupEditor, RoleDatalist, RoleInput } from '../components/CueLineupEditor';
import { BreakLengthField, CuePlaylistEditor } from '../components/CuePlaylistEditor';
import { CuePlayerPanel, MusicFolderPicker } from '../components/CuePlayerPanel';
import { CueProgressBar } from '../components/CueProgressBar';
import { CueTransitionPicker } from '../components/CueTransitionPicker';
import { SongVolumeField } from '../components/SongVolumeField';
import {
  ARMED_BUTTON,
  CopyField,
  DANGER_BUTTON,
  FIELD,
  FIELD_BASE,
  GHOST_BUTTON,
  PANEL,
  PRIMARY_BUTTON,
  SceneSelect,
  SectionLabel,
} from '../components/cuePanelUi';
import { useConfirm } from '../hooks/useConfirm';
import { PopoverMenu, RowMenuItem } from '../components/RowOverflowMenu';

// ── Shared styles ─────────────────────────────────────────────────────────────

// Compact per-song jump button: shape only, pair with one color set.
const JUMP_BASE =
  'flex h-8 min-w-8 shrink-0 cursor-pointer items-center justify-center gap-1 rounded-md border bg-transparent px-2 text-xs font-semibold disabled:cursor-default disabled:opacity-40';
const JUMP_IDLE = `${JUMP_BASE} border-[#2a2a2a] text-[#888] enabled:hover:text-white`;
const JUMP_ARMED = `${JUMP_BASE} border-amber-400/70 text-amber-300`;

// ── Connection status indicator ───────────────────────────────────────────────

/** `host`: the streamer's panel, talking to OBS. `helper`: someone controlling it through an invite link. */
type PanelMode = 'host' | 'helper';

const DOT_COLORS: Record<ObsStatus, string> = {
  connected: 'bg-[#22c55e] shadow-[0_0_6px_#22c55e]',
  connecting: 'bg-[#eab308] shadow-[0_0_6px_#eab308]',
  error: 'bg-[#ef4444] shadow-[0_0_6px_#ef4444]',
};

const DOT_LABELS: Record<PanelMode, Record<ObsStatus, string>> = {
  host: {
    connected: 'OBS connected',
    connecting: 'Connecting to OBS…',
    error: 'OBS not connected',
  },
  helper: {
    connected: "Connected to the streamer's OBS",
    connecting: 'Joining…',
    error: 'Not connected',
  },
};

function ConnectionDot({ status, mode }: { readonly status: ObsStatus; readonly mode: PanelMode }) {
  return (
    <span className="inline-flex items-center gap-[5px] text-xs text-[#aaa]">
      <span className={`inline-block size-2 rounded-full ${DOT_COLORS[status]}`} />
      {DOT_LABELS[mode][status]}
    </span>
  );
}

/** `21:04` — local wall-clock time, for expiry and the activity line. */
function formatClock(ms: number, seconds = false): string {
  return new Date(ms).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    ...(seconds ? { second: '2-digit' } : {}),
  });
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
const AUTO_SCENE_STORAGE_KEY = 'cueControl.autoScene';
const HELPER_NAME_STORAGE_KEY = 'cueControl.helperName';
/** How far before a song's start a jump lands, so the song doesn't start mid-beat. */
const LEAD_IN_MS = 2_000;
/** How long after a jump to read back where OBS started, and how far off counts as a miss. */
const JUMP_CHECK_DELAY_MS = 1_200;
const JUMP_TOLERANCE_MS = 300;
/** How long a first click stays armed, waiting for the confirming second click. */
const NUDGE_MS = 10_000;
/** Stable stand-in while no show is loaded, so effects keyed on the cues don't re-run every render. */
const NO_CUES: Cue[] = [];
const NO_PLAYERS: CuePlayer[] = [];

function loadFlag(key: string, fallback: boolean): boolean {
  try {
    const value = localStorage.getItem(key);
    return value === null ? fallback : value === 'on';
  } catch {
    return fallback;
  }
}

function storeFlag(key: string, on: boolean) {
  try {
    localStorage.setItem(key, on ? 'on' : 'off');
  } catch {
    // Not remembering it is fine.
  }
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

// ── Scene picker ──────────────────────────────────────────────────────────────

// ── Apply to all songs ────────────────────────────────────────────────────────

/** Fields set on every song at once; a missing field leaves each song's own value. */
interface BulkFields {
  artist?: string;
  artUrl?: string;
}

/** Sets the artist and/or the artwork on every song (not blanks), for a show by one artist. */
function applyBulk<T extends { artist: string; artUrl: string | null; blank: boolean }>(items: T[], fields: BulkFields): T[] {
  return items.map((item) => item.blank ? item : ({
    ...item,
    ...(fields.artist !== undefined ? { artist: fields.artist } : {}),
    ...(fields.artUrl !== undefined ? { artUrl: fields.artUrl } : {}),
  }));
}

function ApplyToAllBar({
  count,
  disabled,
  onApply,
}: {
  readonly count: number;
  readonly disabled: boolean;
  /** Returns false when the change was cancelled, so the fields keep their text. */
  readonly onApply: (fields: BulkFields) => boolean | Promise<boolean>;
}) {
  const [artist, setArtist] = useState('');
  const [artUrl, setArtUrl] = useState('');
  const artistValue = artist.trim();
  const artValue = artUrl.trim();
  const badArt = artValue !== '' && !isHttpUrl(artValue);
  const canApply = !disabled && !badArt && (artistValue !== '' || artValue !== '');

  async function apply() {
    if (!canApply) return;
    const applied = await onApply({
      ...(artistValue ? { artist: artistValue } : {}),
      ...(artValue ? { artUrl: artValue } : {}),
    });
    if (applied) {
      setArtist('');
      setArtUrl('');
    }
  }

  return (
    <div className="mb-3 rounded-md border border-[#2a2a2a] bg-[#1e1e1e] p-2">
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void apply();
        }}
      >
        <span className="w-full text-[11px] font-semibold text-[#888] sm:w-auto">All {count} songs</span>
        <input
          value={artist}
          disabled={disabled}
          onChange={(e) => setArtist(e.target.value)}
          placeholder="Artist"
          aria-label="Artist for all songs"
          className={`${FIELD} min-w-[140px] flex-1`}
        />
        <input
          value={artUrl}
          disabled={disabled}
          onChange={(e) => setArtUrl(e.target.value)}
          placeholder="https://… artwork URL"
          aria-label="Artwork URL for all songs"
          className={`${FIELD_BASE} min-w-[180px] flex-[1.5] text-[13px] ${badArt ? 'text-red-400' : 'text-white'}`}
        />
        <button type="submit" disabled={!canApply} className={GHOST_BUTTON}>
          <ListChecks size={14} />
          Apply to all
        </button>
      </form>
      <p className="mt-1.5 mb-0 text-[11px] text-[#666]">
        For a show by one artist. Leave a field empty to keep each song&apos;s own value.
      </p>
    </div>
  );
}

// ── Cue sheet editor ──────────────────────────────────────────────────────────

/** Where the rows being edited came from: an uploaded cue sheet, a video's chapters, or the live show. */
type DraftOrigin = 'file' | 'video' | 'files' | 'live';

interface CueDraft {
  origin: DraftOrigin;
  /** File name, or "Current cue sheet" when editing the live show. */
  label: string;
  /** Show name saved with the cues. */
  name: string;
  rows: CueDraftRow[];
  /** Lineup columns; each row's `roles` points at these ids. */
  players: CuePlayer[];
  /** Lines the cue sheet parser couldn't read. */
  skipped: CueParseError[];
  /** Length of the imported video, when known. */
  videoDurationMs: number | null;
  /** `playlist`: one song file per row, played in row order. */
  kind: CueShowKind;
  /** Playlist drafts: the folder new files are added from. */
  folder: string;
}

/** How many song files are read at once (each read loads its own MediaInfo instance). */
const READ_CONCURRENCY = 4;

// Mobile: time | artist | remove, with the title and then the scene under the artist.
// From sm up: one line.
// Drag handle | time | artist | remove. Mobile stacks the title and then the scene under the
// artist; from sm up it's one line.
const EDITOR_GRID =
  'grid grid-cols-[20px_104px_minmax(0,1fr)_68px] gap-x-2 sm:grid-cols-[20px_116px_minmax(0,1fr)_minmax(0,1fr)_150px_68px]';

const ROW_ICON_BUTTON =
  'flex size-8 cursor-pointer items-center justify-center rounded-md border bg-transparent';
const BLANK_TOGGLE_ON = `${ROW_ICON_BUTTON} border-amber-400/40 text-amber-300`;
const BLANK_TOGGLE_OFF = `${ROW_ICON_BUTTON} border-transparent text-[#888] hover:text-white`;

interface CueRowProps {
  readonly row: CueDraftRow;
  readonly index: number;
  readonly songNumber: number | null;
  readonly problem: string | undefined;
  readonly durationMs: number | null;
  readonly scenes: string[];
  readonly scenesKnown: boolean;
  /** Where the show video is now, or null when OBS isn't playing it. */
  readonly getVideoMs: (() => number) | null;
  readonly onUpdate: (fields: Partial<CueDraftRow>) => void;
  readonly onRemove: () => void;
}

function SortableCueRow({
  row,
  index: i,
  songNumber,
  problem,
  durationMs,
  scenes,
  scenesKnown,
  getVideoMs,
  onUpdate,
  onRemove,
}: CueRowProps) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({
    id: row.id,
  });
  const startMs = parseCueTime(row.time);
  const badTime = row.time.trim() !== '' && startMs === null;
  const afterEnd = startMs !== null && durationMs !== null && startMs >= durationMs;

  let rowColors = row.blank ? 'border-dashed border-[#3a3a3a] bg-[#161616]' : 'border-[#2a2a2a] bg-[#1e1e1e]';
  if (isDragging) rowColors = 'relative z-10 border-[#555] bg-[#242424] shadow-[0_8px_24px_rgba(0,0,0,0.6)]';

  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={`${EDITOR_GRID} gap-y-1.5 rounded-md border p-2 ${rowColors}`}
    >
      <button
        type="button"
        ref={setActivatorNodeRef}
        {...attributes}
        {...listeners}
        aria-label={`Move row ${i + 1}`}
        title="Drag to move this song. Start times stay in place."
        className="col-start-1 row-start-1 flex h-8 cursor-grab touch-none items-center justify-center rounded border-none bg-transparent p-0 text-[#555] hover:text-[#aaa] active:cursor-grabbing"
      >
        <GripVertical size={14} />
      </button>
      <div className="relative col-start-2 row-start-1">
        <input
          id={`cue-time-${row.id}`}
          value={row.time}
          onChange={(e) => onUpdate({ time: e.target.value })}
          placeholder="m:ss"
          aria-label={`Start time, row ${i + 1}`}
          className={`${FIELD_BASE} w-full pr-8 font-mono text-[13px] ${badTime ? 'text-red-400' : 'text-white'}`}
        />
        <button
          type="button"
          disabled={!getVideoMs}
          onClick={() => getVideoMs && onUpdate({ time: formatCueTimeExact(getVideoMs()) })}
          aria-label={`Use the video's current time for row ${i + 1}`}
          title={getVideoMs ? "Use the video's current time" : 'Play or pause the show video in OBS to grab its time'}
          className="absolute top-1/2 right-1 flex size-6 -translate-y-1/2 cursor-pointer items-center justify-center rounded border-none bg-transparent p-0 text-[#777] enabled:hover:bg-white/10 enabled:hover:text-white disabled:cursor-default disabled:opacity-30"
        >
          <Timer size={14} />
        </button>
      </div>
      {row.blank ? (
        <input
          value={row.title}
          onChange={(e) => onUpdate({ title: e.target.value })}
          placeholder="Blank: hidden on the overlays. Label (optional), e.g. MC"
          aria-label={`Blank label, row ${i + 1}`}
          className={`${FIELD_BASE} col-start-3 row-start-1 w-full text-[13px] text-[#aaa] italic sm:col-span-2`}
        />
      ) : (
        <>
          <input
            value={row.artist}
            onChange={(e) => onUpdate({ artist: e.target.value })}
            placeholder={songNumber ? `Artist (song ${songNumber})` : 'Artist'}
            aria-label={`Artist, row ${i + 1}`}
            className={`${FIELD} col-start-3 row-start-1 w-full`}
          />
          <input
            value={row.title}
            onChange={(e) => onUpdate({ title: e.target.value })}
            placeholder="Title"
            aria-label={`Title, row ${i + 1}`}
            className={`${FIELD} col-start-3 row-start-2 w-full sm:col-start-4 sm:row-start-1`}
          />
        </>
      )}
      <SceneSelect
        value={row.scene}
        scenes={scenes}
        scenesKnown={scenesKnown}
        disabled={false}
        label={`OBS scene, row ${i + 1}`}
        className={`col-start-3 w-full sm:col-start-5 sm:row-start-1 ${row.blank ? 'row-start-2' : 'row-start-3'}`}
        onChange={(scene) => onUpdate({ scene })}
      />
      <div className="col-start-4 row-start-1 flex gap-1 sm:col-start-6">
        <button
          type="button"
          onClick={() => onUpdate({ blank: !row.blank })}
          aria-label={row.blank ? `Make row ${i + 1} a song` : `Make row ${i + 1} a blank`}
          aria-pressed={row.blank}
          title={row.blank ? 'Blank: hidden on the overlays. Click to make it a song' : 'Make this a blank (hidden on the overlays)'}
          className={row.blank ? BLANK_TOGGLE_ON : BLANK_TOGGLE_OFF}
        >
          <EyeOff size={14} />
        </button>
        <button
          type="button"
          onClick={onRemove}
          aria-label={`Remove row ${i + 1}`}
          title="Remove"
          className={`${ROW_ICON_BUTTON} border-transparent text-[#888] hover:border-red-500/40 hover:text-red-400`}
        >
          <Trash2 size={14} />
        </button>
      </div>
      {problem && <p className="col-span-full m-0 text-xs text-red-400">{problem}</p>}
      {!problem && afterEnd && (
        <p className="col-span-full m-0 text-xs text-amber-400">
          Starts after the video ends ({formatCueTime(durationMs)})
        </p>
      )}
    </li>
  );
}

function CueSheetEditor({
  rows,
  durationMs,
  scenes,
  scenesKnown,
  getVideoMs,
  onChange,
}: {
  readonly rows: CueDraftRow[];
  readonly durationMs: number | null;
  readonly scenes: string[];
  readonly scenesKnown: boolean;
  readonly getVideoMs: (() => number) | null;
  readonly onChange: (rows: CueDraftRow[]) => void;
}) {
  const { problems } = draftRowsToCues(rows);
  const numbers = songNumbers(rows);
  const [addedRowId, setAddedRowId] = useState<string | null>(null);
  useEffect(() => {
    if (addedRowId) document.getElementById(`cue-time-${addedRowId}`)?.focus();
  }, [addedRowId]);

  // Same sensors as the set list panel: a 5 px drag with the mouse, a short hold on touch.
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  function handleDragEnd({ active, over }: DragEndEvent) {
    if (!over || active.id === over.id) return;
    const from = rows.findIndex((r) => r.id === active.id);
    const to = rows.findIndex((r) => r.id === over.id);
    if (from < 0 || to < 0) return;
    onChange(moveCueRow(rows, from, to));
  }

  function update(id: string, fields: Partial<CueDraftRow>) {
    onChange(rows.map((row) => (row.id === id ? { ...row, ...fields } : row)));
  }

  function addRow(blank = false) {
    const row = newDraftRow({ blank });
    onChange([...rows, row]);
    setAddedRowId(row.id);
  }

  return (
    <div>
      {/* px matches a row's p-2 plus its 1px border, so the labels line up with the inputs. */}
      <div className={`${EDITOR_GRID} mb-1 hidden px-[9px] text-[11px] font-semibold text-[#666] sm:grid`}>
        <span />
        <span>Time</span>
        <span>Artist</span>
        <span>Title</span>
        <span>Scene</span>
      </div>
      <DndContext sensors={sensors} onDragEnd={handleDragEnd}>
        <SortableContext items={rows.map((r) => r.id)} strategy={verticalListSortingStrategy}>
          <ol className="m-0 mb-3 flex max-h-[420px] list-none flex-col gap-1.5 overflow-y-auto p-0">
            {rows.map((row, i) => (
              <SortableCueRow
                key={row.id}
                row={row}
                index={i}
                songNumber={numbers[i]}
                problem={problems.get(row.id)}
                durationMs={durationMs}
                scenes={scenes}
                scenesKnown={scenesKnown}
                getVideoMs={getVideoMs}
                onUpdate={(fields) => update(row.id, fields)}
                onRemove={() => onChange(rows.filter((r) => r.id !== row.id))}
              />
            ))}
          </ol>
        </SortableContext>
      </DndContext>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <button type="button" onClick={() => addRow()} className={GHOST_BUTTON}>
          <Plus size={14} />
          Add song
        </button>
        <button type="button" onClick={() => addRow(true)} className={GHOST_BUTTON}>
          <EyeOff size={14} />
          Add blank
        </button>
        <p className="m-0 text-xs text-[#666]">
          Times like <code>3:12</code>, <code>1:02:45</code> or <code>3:12.500</code>, or{' '}
          <Timer size={11} className="inline align-[-1px]" /> to use where the video is now. Songs are saved in time order. A
          blank (MC talk, intermission) hides Now Playing from its time until the next song. Drag{' '}
          <GripVertical size={11} className="inline align-[-1px]" /> to move a song to another slot: the start times
          stay where they are.
        </p>
      </div>
    </div>
  );
}

// ── Lineup ────────────────────────────────────────────────────────────────────

/** What the cue sheet editor and the song list show: cue details, or each player's role. */
type ViewMode = 'cue' | 'lineup';

const VIEW_MODE_STORAGE_KEY = 'cueControl.viewMode';

function loadViewMode(): ViewMode {
  try {
    return localStorage.getItem(VIEW_MODE_STORAGE_KEY) === 'lineup' ? 'lineup' : 'cue';
  } catch {
    return 'cue';
  }
}

function storeViewMode(mode: ViewMode) {
  try {
    localStorage.setItem(VIEW_MODE_STORAGE_KEY, mode);
  } catch {
    // Storage blocked: the mode just isn't remembered.
  }
}

const VIEW_MODES: { mode: ViewMode; label: string; Icon: typeof Rows3 }[] = [
  { mode: 'cue', label: 'Cue', Icon: Rows3 },
  { mode: 'lineup', label: 'Lineup', Icon: Users },
];

const MODE_BUTTON_BASE =
  'flex cursor-pointer items-center gap-1.5 rounded border-none px-3 py-[5px] text-[13px] font-semibold';
const MODE_BUTTON_ACTIVE = `${MODE_BUTTON_BASE} bg-white/10 text-white`;
const MODE_BUTTON_IDLE = `${MODE_BUTTON_BASE} bg-transparent text-[#888] hover:text-white`;

function ModeSwitch({
  mode,
  playerCount,
  onChange,
}: {
  readonly mode: ViewMode;
  readonly playerCount: number;
  readonly onChange: (mode: ViewMode) => void;
}) {
  return (
    <div role="radiogroup" aria-label="View" className="inline-flex rounded-md border border-[#2a2a2a] p-0.5">
      {VIEW_MODES.map(({ mode: m, label, Icon }) => (
        <button
          key={m}
          type="button"
          role="radio"
          aria-checked={mode === m}
          onClick={() => onChange(m)}
          title={m === 'cue' ? 'Times, artwork and scenes' : "Each player's role per song"}
          className={mode === m ? MODE_BUTTON_ACTIVE : MODE_BUTTON_IDLE}
        >
          <Icon size={14} />
          {label}
          {m === 'lineup' && playerCount > 0 && <span className="text-[11px] text-[#888]">{playerCount}</span>}
        </button>
      ))}
    </div>
  );
}

/** A player's role in a live cue; saves when the field loses focus, like the artwork URL. */
function LiveRoleInput({
  role,
  list,
  label,
  disabled,
  onSave,
}: {
  readonly role: string;
  readonly list: string;
  readonly label: string;
  readonly disabled: boolean;
  readonly onSave: (role: string) => void;
}) {
  const [draft, setDraft] = useState(role);
  // Follow saves made elsewhere (another panel, a helper) when not mid-edit.
  const [lastSaved, setLastSaved] = useState(role);
  if (role !== lastSaved) {
    setLastSaved(role);
    setDraft(role);
  }
  return (
    <RoleInput
      value={draft}
      list={list}
      disabled={disabled}
      aria-label={label}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        if (draft.trim() !== role) onSave(draft.trim());
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
      }}
    />
  );
}

const LIVE_ROLES_LIST_ID = 'cue-live-roles';

// Cue mode wraps the artwork and scene under the song on narrow screens. Lineup mode keeps
// one line and scrolls sideways, so the role columns line up under the player names.
const SONG_LIST: Record<ViewMode, string> = {
  cue: 'm-0 flex list-none flex-col gap-1.5 p-0',
  lineup: 'm-0 flex w-max min-w-full list-none flex-col gap-1.5 p-0',
};
const SONG_ROW_LAYOUT: Record<ViewMode, string> = {
  cue: 'flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md border px-2.5 py-2',
  lineup: 'flex items-center gap-x-3 rounded-md border px-2.5 py-2',
};
const ROLE_COLUMN = 'w-[130px] shrink-0';

// ── Control panel ─────────────────────────────────────────────────────────────

const VIDEO_TIP =
  'Add a chapter marker at the start of each song, named "Artist - Title", in your video editor and export with chapters. Or use a cue sheet.';

function stripExtension(fileName: string): string {
  return fileName.replace(/\.[^.]+$/, '');
}

/** Saves the cues as a `.cue` file, artwork URLs and lineup included, via a temporary download link. */
function downloadCueSheet(name: string, cues: Cue[], players: CuePlayer[]) {
  downloadText(`${safeFileName(name, 'cue-sheet')}.cue`, formatCueSheet(name, cues, players), 'text/plain');
}

/** Saves the lineup (each player's role per cue) as a `.csv` file for a spreadsheet. */
function downloadLineupCsv(name: string, cues: Cue[], players: CuePlayer[]) {
  downloadText(`${safeFileName(name, 'cue-sheet')} lineup.csv`, formatLineupCsv(cues, players), 'text/csv');
}

/** Saves every cue with its details (artwork, scene, playlist file, roles) as a `.csv` file for a spreadsheet. */
function downloadCueSheetCsv(name: string, cues: Cue[], players: CuePlayer[], playlist: boolean) {
  downloadText(`${safeFileName(name, 'cue-sheet')}.csv`, formatCueSheetCsv(cues, players, playlist), 'text/csv');
}

/** The Export button: a dropdown of the cue sheet's download formats. */
function ExportMenu({
  name,
  cues,
  players,
  playlist,
  disabled = false,
  className = '',
}: {
  readonly name: string;
  readonly cues: Cue[];
  readonly players: CuePlayer[];
  readonly playlist: boolean;
  readonly disabled?: boolean;
  /** Layout only (margins). */
  readonly className?: string;
}) {
  return (
    <PopoverMenu
      renderTrigger={({ ref, onClick, open }) => (
        <button
          ref={ref}
          type="button"
          disabled={disabled}
          onClick={onClick}
          aria-haspopup="menu"
          aria-expanded={open}
          className={`${GHOST_BUTTON} ${className}`}
        >
          <Download size={14} />
          Export
          <ChevronDown size={14} />
        </button>
      )}
    >
      <RowMenuItem
        icon={<FileText size={14} />}
        label="Cue sheet (.cue)"
        onClick={() => downloadCueSheet(name, cues, players)}
      />
      <RowMenuItem
        icon={<FileSpreadsheet size={14} />}
        label="Spreadsheet (.csv)"
        onClick={() => downloadCueSheetCsv(name, cues, players, playlist)}
      />
      <RowMenuItem
        icon={<Users size={14} />}
        label="Lineup only (.csv)"
        disabled={players.length === 0}
        onClick={() => downloadLineupCsv(name, cues, players)}
      />
    </PopoverMenu>
  );
}

function safeFileName(name: string, fallback: string): string {
  return name.trim().replace(/[\\/:*?"<>|]+/g, '-') || fallback;
}

function downloadText(fileName: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type: `${type};charset=utf-8` }));
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.click();
  URL.revokeObjectURL(url);
}

interface SceneRename {
  from: string;
  to: string;
  /** Bumped per rename, so renaming back and forth still reaches the panel. */
  seq: number;
}

interface CueControlPanelProps {
  readonly mode: PanelMode;
  readonly source: CueSource;
  /** Top of the first section: the OBS connection form, or a helper's remote status. */
  readonly connection: ReactNode;
  /** Lists OBS media inputs for the source picker (a helper's go through the streamer's panel). */
  readonly listMediaInputs?: () => Promise<MediaInput[]>;
  readonly autoScene: boolean;
  readonly onAutoSceneChange: (on: boolean) => void | Promise<void>;
  readonly activity: CueActivity | null;
  /** A scene renamed in OBS, so an open draft follows it. */
  readonly renamedScene?: SceneRename | null;
  /** Helper's panel only: the helper's own OBS, whose scenes follow the show. */
  readonly guestObs?: GuestObsScenes;
  /** Streamer's panel only: the in-browser player for playlist shows. */
  readonly playlistPlayer?: PlaylistPlayer;
  /** Streamer's panel only: why moving on to the next song file failed. */
  readonly playlistError?: string | null;
  /** Streamer's panel only: a gap counting down or a break waiting for Play. */
  readonly playlistWait?: PlaylistWait | null;
  /** Streamer's panel only: whether this panel plays the playlist's audio right now. */
  readonly drivingPlaylist?: boolean;
  /** Sections after the song list (the streamer's remote-helper and overlay URL sections). */
  readonly children?: ReactNode;
}

/**
 * The cue control panel. The streamer's copy runs on OBS directly; a helper's copy runs on
 * the same `CueSource` shape relayed through the streamer's panel, so both share this UI.
 */
function CueControlPanel({
  mode,
  source,
  connection,
  listMediaInputs,
  autoScene,
  onAutoSceneChange,
  activity,
  renamedScene,
  guestObs,
  playlistPlayer,
  playlistError = null,
  playlistWait = null,
  drivingPlaylist = false,
  children,
}: CueControlPanelProps) {
  const {
    status,
    mediaError,
    media,
    show,
    showLoaded,
    saveShow,
    mediaAction,
    seekMedia,
    nudgeMedia,
    scenes,
    programScene,
    studioMode,
    switchScene,
  } = source;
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

  // ── Video source picker ──
  const [inputs, setInputs] = useState<MediaInput[]>([]);
  const refreshInputs = useCallback(async () => {
    if (!listMediaInputs) return;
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

  const playlist = isPlaylistShow(show);

  function chooseSource(name: string) {
    const base = show ?? { name: '', cues: [], players: [] };
    void save({ ...base, sourceName: name });
  }

  // ── Cue sheet import + editing ──
  const cueFileRef = useRef<HTMLInputElement>(null);
  const videoFileRef = useRef<HTMLInputElement>(null);
  const songFilesRef = useRef<HTMLInputElement>(null);
  /** Playlist rows whose files are still being read. */
  const [readingRows, setReadingRows] = useState<ReadonlySet<string>>(() => new Set());
  const [draft, setDraft] = useState<CueDraft | null>(null);
  const [viewMode, setViewModeState] = useState<ViewMode>(loadViewMode);
  function setViewMode(mode: ViewMode) {
    setViewModeState(mode);
    storeViewMode(mode);
  }
  const [dragging, setDragging] = useState(false);
  const [readingFile, setReadingFile] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);

  /**
   * Lineup for freshly imported rows: the file's own players when it lists any, otherwise
   * the current show's, with their roles carried over song by song.
   */
  function withLineup(rows: CueDraftRow[], filePlayers: CuePlayer[] = []): { rows: CueDraftRow[]; players: CuePlayer[] } {
    const prev = show?.cues ?? [];
    const scened = withPreviousScenes(rows, prev);
    if (filePlayers.length > 0) return { rows: scened, players: filePlayers };
    return { rows: withPreviousRoles(scened, prev), players: show?.players ?? [] };
  }

  /** Several files, or any audio file, start a playlist; one video is read for its chapters. */
  function readDropped(files: File[]) {
    if (files.length === 0 || readingFile) return;
    const media = files.filter(isMediaFile);
    if (mode === 'host' && (media.length > 1 || media.some(isAudioFile))) addSongFiles(media);
    else void readFile(files[0]);
  }

  /** The music folder's name, stored with a playlist so the panel can say where its files are. */
  function defaultFolder(): string {
    return playlistPlayer?.folder.name ?? show?.folder ?? '';
  }

  /**
   * Adds song files to the open playlist draft (or starts one), then reads each file's
   * length and tags in the background.
   */
  function addSongFiles(files: File[]) {
    setImportError(null);
    if (files.length === 0) return;
    const base = draft?.kind === 'playlist' ? draft : null;
    const folder = base?.folder ?? defaultFolder();
    // New songs lead into the next the way the last song in the list does.
    const lastNext =
      base?.rows.at(-1)?.next ?? (isPlaylistShow(show) ? show?.cues.at(-1)?.next : undefined) ?? DEFAULT_TRANSITION;
    const added = files.map((file) => {
      const { artist, title } = splitArtistTitle(stripExtension(file.name));
      return {
        file,
        // A picked or dropped file only comes with its name: it's looked up in the music folder.
        row: newDraftRow({ artist, title, next: lastNext, file: { path: file.name, durationMs: null } }),
      };
    });
    const newRows = added.map((a) => a.row);
    if (base) {
      setDraft({ ...base, rows: [...base.rows, ...newRows] });
    } else {
      const prev = show?.cues ?? [];
      setDraft({
        origin: 'files',
        label: files.length === 1 ? files[0].name : `${files.length} song files`,
        name: show?.name ?? '',
        ...(isPlaylistShow(show)
          ? { rows: [...cuesToDraftRows(prev), ...newRows], players: show?.players ?? [] }
          : withLineup(newRows)),
        skipped: [],
        videoDurationMs: null,
        kind: 'playlist',
        folder,
      });
    }
    setReadingRows((prev) => new Set([...prev, ...newRows.map((r) => r.id)]));

    const queue = [...added];
    const readNext = async (): Promise<void> => {
      const next = queue.shift();
      if (!next) return;
      const { file, row } = next;
      try {
        const info = await readMediaInfo(file);
        setDraft((d) => {
          if (!d) return d;
          return {
            ...d,
            rows: d.rows.map((r) => {
              if (r.id !== row.id) return r;
              // Tags win over the file name, but never over what was typed meanwhile.
              const typed = r.artist !== row.artist || r.title !== row.title;
              return {
                ...r,
                artist: !typed && info.artist ? info.artist : r.artist,
                title: !typed && info.title ? info.title : r.title,
                album: r.album || info.album,
                file: { path: r.file?.path ?? '', durationMs: info.durationMs },
              };
            }),
          };
        });
      } catch (err) {
        console.error('[CueControl] reading a song file failed:', err);
      } finally {
        setReadingRows((prev) => {
          const left = new Set(prev);
          left.delete(row.id);
          return left;
        });
      }
      return readNext();
    };
    for (let i = 0; i < Math.min(READ_CONCURRENCY, added.length); i++) void readNext();
  }

  async function readFile(file: File) {
    setImportError(null);
    if (!isVideoFile(file) && !isAudioFile(file)) {
      const parsed = parseCueSheet(await file.text());
      setDraft({
        origin: 'file',
        label: file.name,
        name: parsed.name || stripExtension(file.name),
        ...withLineup(cuesToDraftRows(parsed.cues), parsed.players),
        skipped: parsed.errors,
        videoDurationMs: null,
        kind: parsed.kind,
        folder: parsed.kind === 'playlist' ? defaultFolder() : '',
      });
      return;
    }
    if (isAudioFile(file)) {
      if (mode === 'host') addSongFiles([file]);
      return;
    }
    setReadingFile(file.name);
    try {
      const { chapters, durationMs } = await readVideoChapters(file);
      if (chapters.length === 0) {
        setImportError(
          `${file.name} has no chapter markers. ${VIDEO_TIP}${mode === 'host' ? ' To play it as one song, use Song files.' : ''}`,
        );
        return;
      }
      setDraft({
        origin: 'video',
        label: file.name,
        name: stripExtension(file.name),
        ...withLineup(chapters.map((c) => newDraftRow({ time: formatCueTimeExact(c.startMs), ...parseCueLabel(c.title) }))),
        skipped: [],
        videoDurationMs: durationMs,
        kind: 'video',
        folder: '',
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
      label: isPlaylistShow(show) ? 'Current playlist' : 'Current cue sheet',
      name: show.name,
      rows: cuesToDraftRows(show.cues),
      players: show.players,
      skipped: [],
      videoDurationMs: null,
      kind: isPlaylistShow(show) ? 'playlist' : 'video',
      folder: defaultFolder(),
    });
  }

  const draftIsPlaylist = draft?.kind === 'playlist';
  const draftResult = draft
    ? draftIsPlaylist
      ? playlistRowsToCues(draft.rows, draft.players)
      : draftRowsToCues(draft.rows, draft.players)
    : null;
  const draftLineupProblem = draft ? lineupProblem(draft.players) : null;
  const draftReading = draftIsPlaylist && draft.rows.some((r) => readingRows.has(r.id));
  const draftSavable =
    draftResult !== null &&
    draftResult.problems.size === 0 &&
    draftResult.cues.length > 0 &&
    !draftLineupProblem &&
    !draftReading;
  const draftPlayers = draft?.players.map((p) => ({ ...p, name: p.name.trim() })) ?? [];
  const draftPaths = draftIsPlaylist ? draft.rows.flatMap((r) => (r.file?.path ? [r.file.path] : [])) : [];
  const draftMissing = new Set(playlistPlayer?.findMissing(draftPaths) ?? []);

  function saveDraft() {
    if (!draft || !draftResult) return;
    const next: CueShow = {
      name: draft.name,
      sourceName,
      cues: mergeArtwork(draftResult.cues, show?.cues ?? []),
      players: draftPlayers,
    };
    if (draft.kind === 'playlist') {
      next.kind = 'playlist';
      const folder = playlistPlayer?.folder.name ?? draft.folder.trim();
      if (folder) next.folder = folder;
    }
    void save(next).then((ok) => {
      if (ok) setDraft(null);
    });
  }

  function clearShow() {
    if (!show || !window.confirm('Remove the cue sheet from OBS? The overlays go blank right away.')) return;
    void save({ name: '', sourceName, cues: [], players: [] });
  }

  function saveArtwork(trackNumber: number, artUrl: string | null) {
    if (!show) return;
    void save({ ...show, cues: show.cues.map((c) => (c.trackNumber === trackNumber ? { ...c, artUrl } : c)) });
  }

  async function applyToLiveShow(fields: BulkFields): Promise<boolean> {
    if (!show) return false;
    const what = [fields.artist !== undefined && `artist "${fields.artist}"`, fields.artUrl !== undefined && 'the artwork']
      .filter(Boolean)
      .join(' and ');
    if (!window.confirm(`Set ${what} on all ${show.cues.filter((c) => !c.blank).length} songs? The overlays update right away.`)) return false;
    return save({ ...show, cues: applyBulk(show.cues, fields) });
  }

  const players = show?.players ?? NO_PLAYERS;
  const liveRoleOptions = useMemo(() => collectRoleOptions((show?.cues ?? NO_CUES).map((c) => c.roles)), [show]);

  function saveRole(trackNumber: number, playerId: string, role: string) {
    if (!show) return;
    void save({
      ...show,
      cues: show.cues.map((c) =>
        c.trackNumber === trackNumber ? { ...c, roles: cleanRoles({ ...c.roles, [playerId]: role }, show.players) } : c,
      ),
    });
  }

  function saveTransition(trackNumber: number, transition: CueTransition) {
    if (!show) return;
    const cues = show.cues.map((c) => (c.trackNumber === trackNumber ? { ...c, next: transition } : c));
    void save({ ...show, cues: withPlaylistTimes(cues) });
  }

  /** A playlist song's own fader (0–1, replacing the master volume), or none to follow the master. */
  function saveSongVolume(trackNumber: number, volume: number | undefined) {
    if (!show) return;
    const cues = show.cues.map((c) => {
      if (c.trackNumber !== trackNumber) return c;
      const { volume: _old, ...rest } = c;
      return volume === undefined ? rest : { ...rest, volume };
    });
    void save({ ...show, cues });
  }

  /** A blank with no file: seconds of silence before the next song, or none to wait for Play. */
  function saveBreakLength(trackNumber: number, breakMs: number | undefined) {
    if (!show) return;
    const cues = show.cues.map((c) => {
      if (c.trackNumber !== trackNumber) return c;
      const { breakMs: _old, ...rest } = c;
      return breakMs ? { ...rest, breakMs } : rest;
    });
    void save({ ...show, cues: withPlaylistTimes(cues) });
  }

  function saveScene(trackNumber: number, scene: string | null) {
    if (!show) return;
    void save({ ...show, cues: show.cues.map((c) => (c.trackNumber === trackNumber ? { ...c, scene } : c)) });
  }

  // The saved show follows a rename in LocalCueControl; an open draft follows it here.
  useEffect(() => {
    if (!renamedScene) return;
    const { from, to } = renamedScene;
    setDraft((d) => d && { ...d, rows: d.rows.map((row) => (row.scene === from ? { ...row, scene: to } : row)) });
  }, [renamedScene]);

  // ── Live position ──
  useTicker(media?.state === 'playing' || playlistWait?.kind === 'gap', 250);
  const cues = show?.cues ?? NO_CUES;
  const numbers = songNumbers(cues);
  const songCount = cues.filter((c) => !c.blank).length;
  const draftBlankCount = draft?.rows.filter((r) => r.blank).length ?? 0;
  const draftSongCount = (draft?.rows.length ?? 0) - draftBlankCount;
  const cursor = media ? mediaCursorNow(media) : null;
  const currentIndex = media && media.state !== 'stopped' && cursor !== null ? currentCueIndex(cues, cursor) : -1;
  const nextCue = cursor !== null && media?.state !== 'stopped' ? cues[currentIndex + 1] : undefined;
  const mediaLabel = !media
    ? mediaError ?? (sourceName || playlist ? 'Waiting for OBS…' : 'Pick the video source above')
    : media.state === 'stopped'
      ? 'Stopped'
      : `${media.state === 'playing' ? 'Playing' : 'Paused'} · ${formatCueTime(cursor ?? 0)}${
          media.durationMs ? ` / ${formatCueTime(media.durationMs)}` : ''
        }`;

  // ── Playback control ──
  const { armed, confirm } = useConfirm();
  const [leadIn, setLeadIn] = useState(() => loadFlag(LEAD_IN_STORAGE_KEY, true));
  // A playlist's songs each start at the top of their own file, so there's nothing to lead in from.
  const leadInMs = leadIn && !playlist ? LEAD_IN_MS : 0;
  const [playbackError, setPlaybackError] = useState<string | null>(null);
  const canControl = connected && media !== null;

  function runPlayback(command: () => Promise<void>) {
    setPlaybackError(null);
    command().catch((err: unknown) => {
      setPlaybackError(err instanceof Error ? err.message : 'OBS rejected the command');
    });
  }

  // After a jump, check where OBS actually started. A Media Source (ffmpeg) seeks to the
  // keyframe at or before the target and plays from there, so in a video with sparse
  // keyframes it can start seconds early; say so instead of leaving it a mystery.
  const mediaRef = useRef(media);
  useEffect(() => {
    mediaRef.current = media;
  }, [media]);
  const [jumpNote, setJumpNote] = useState<string | null>(null);
  const jumpCheckRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(jumpCheckRef.current), []);

  function jumpTo(index: number) {
    const cue = cues[index];
    if (!cue) return;
    const targetMs = Math.max(0, cue.startMs - leadInMs);
    clearTimeout(jumpCheckRef.current);
    setJumpNote(null);
    runPlayback(async () => {
      await seekMedia(targetMs);
      // A playlist plays in the browser, which starts exactly where it's told.
      if (playlist) return;
      const seekedAt = Date.now();
      jumpCheckRef.current = setTimeout(() => {
        const now = mediaRef.current;
        if (!now || now.state === 'stopped') return;
        // Where the video was at the moment of the seek, extrapolated back from OBS's latest report.
        const offBy = mediaCursorNow(now, seekedAt) - targetMs;
        if (Math.abs(offBy) < JUMP_TOLERANCE_MS) return;
        const what = leadInMs ? 'the lead-in' : 'the song';
        setJumpNote(
          `Started ${(Math.abs(offBy) / 1000).toFixed(1)} s ${offBy < 0 ? 'before' : 'after'} ${what}: ` +
            'a Media Source can only start at the nearest keyframe.',
        );
      }, JUMP_CHECK_DELAY_MS);
    });
  }

  // Counts a song as current from its lead-in, so pressing Next again after a jump
  // moves on instead of landing on the same song.
  /** A helper connected an OBS of their own: each song gets a second scene picker for it. */
  const guestObsOn = guestObs !== undefined && guestObs.status !== 'off';

  const songIndex =
    media && media.state !== 'stopped' && cursor !== null ? currentCueIndex(cues, cursor + leadInMs + 250) : -1;

  // ── Scene switching ──
  // Runs on the streamer's panel only: not in the overlays (several are open at once and
  // would each send the same switch), and not on a helper's panel (its commands go
  // through the streamer's panel anyway).
  /**
   * The playing cue + its scene, as last handled. A switch happens when this changes:
   * entering a cue, or picking a different scene for the cue that's playing. Changing
   * the scene by hand in OBS doesn't change it, so a manual switch isn't undone.
   */
  const handledCueRef = useRef<string | null>(null);
  const mediaState = media?.state ?? null;
  const liveCue = currentIndex >= 0 ? cues[currentIndex] : undefined;
  const liveCueKey = liveCue ? `${liveCue.trackNumber}:${liveCue.scene ?? ''}` : null;
  const liveScene = liveCue?.scene ?? null;

  function toggleAutoScene(on: boolean) {
    runPlayback(async () => onAutoSceneChange(on));
  }

  const prevAutoSceneRef = useRef(autoScene);
  useEffect(() => {
    // Turning it on (here or from a helper's panel) applies the playing song's scene right away.
    if (autoScene && !prevAutoSceneRef.current) handledCueRef.current = null;
    prevAutoSceneRef.current = autoScene;
    if (mode !== 'host') return;
    if (mediaState === 'stopped') {
      handledCueRef.current = null;
      return;
    }
    // Paused: keep the handled cue, so resuming doesn't undo a scene changed by hand.
    if (mediaState !== 'playing' || handledCueRef.current === liveCueKey) return;
    handledCueRef.current = liveCueKey;
    if (!autoScene || !liveScene || liveScene === programScene) return;
    switchScene(liveScene).catch((err: unknown) => {
      setPlaybackError(`Scene "${liveScene}": ${err instanceof Error ? err.message : 'OBS rejected the switch'}`);
    });
  }, [mode, mediaState, liveCueKey, liveScene, autoScene, programScene, switchScene]);

  // The 250 ms ticker can land a switch up to a tick late; re-render right at the boundary.
  const [, onCueBoundary] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (mode !== 'host' || !autoScene || media?.state !== 'playing') return;
    const next = cues[currentIndex + 1];
    if (!next) return;
    const id = setTimeout(onCueBoundary, Math.max(0, next.startMs - mediaCursorNow(media)) + 20);
    return () => clearTimeout(id);
  }, [mode, autoScene, media, cues, currentIndex]);

  /** The lead-in Play counts down before the next song, while a break holds the playlist. */
  const heldNext = playlistWait?.kind === 'hold' ? cues[playlistWait.nextIndex - 1]?.next : undefined;
  const breakLeadInMs = heldNext?.type === 'hold' ? heldNext.ms : 0;

  /** What happens after the playing song, for the Playback section. */
  function playlistStatus(): string | null {
    if (!playlist) return null;
    if (playlistWait?.kind === 'gap') {
      const left = Math.max(0, Math.ceil((playlistWait.until - Date.now()) / 1000));
      return `${playlistWait.leadIn ? 'Lead-in' : 'Gap'} · song ${numbers[playlistWait.nextIndex] ?? playlistWait.nextIndex + 1} starts in ${left} s`;
    }
    if (playlistWait?.kind === 'hold') {
      const nextCue = cues[playlistWait.nextIndex];
      const lead = breakLeadInMs > 0 ? ` after a ${Number((breakLeadInMs / 1000).toFixed(1))} s lead-in` : '';
      return `Break · Play starts ${nextCue?.blank ? 'the next blank' : `song ${numbers[playlistWait.nextIndex]}: ${nextCue?.title ?? ''}`}${lead}`;
    }
    const cue = cues[currentIndex];
    const after = cues[currentIndex + 1];
    if (!cue || !after || media?.ended || media?.state === 'stopped') return null;
    if (isBreakCue(after)) {
      return after.breakMs
        ? `Then a ${formatCueTime(after.breakMs)} blank, then the next song`
        : 'Then a blank: the music stops until Play';
    }
    const t = effectiveTransition(cue);
    const what = after.blank ? 'the next blank' : `song ${numbers[currentIndex + 1]}`;
    if (t.type === 'hold') {
      const lead = t.ms > 0 ? ` after a ${Number((t.ms / 1000).toFixed(1))} s lead-in` : '';
      return `Then a break: stops after this song, Play starts ${what}${lead}`;
    }
    if (t.type === 'gap') return `Then a ${describeTransition(t)}, then ${what}`;
    const at = t.type === 'crossfade' ? after.startMs : cue.startMs + (cue.file?.durationMs ?? 0);
    const left = cursor !== null ? formatCueTime(Math.max(0, at - cursor)) : '';
    return `${t.type === 'crossfade' ? describeTransition(t) : 'Cold start'} into ${what}${left ? ` in ${left}` : ''}`;
  }

  function togglePlay() {
    if (!media) return;
    if (media.state === 'playing') runPlayback(() => mediaAction('pause'));
    else runPlayback(() => mediaAction(media.state === 'stopped' ? 'restart' : 'play'));
  }

  return (
    <div className="min-h-screen bg-[#111] px-4 py-6 text-white sm:p-7">
      <style>{`html, body { width: 100%; height: 100%; }`}</style>
      <div className="mx-auto max-w-[880px]">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <h1 className="m-0 text-lg font-bold">Cue mode{show?.name ? ` · ${show.name}` : ''}</h1>
          <ConnectionDot status={status} mode={mode} />
        </div>

        {/* ── OBS connection (streamer) / remote status (helper) ── */}
        <section className={PANEL}>
          {connection}

          {playlist ? (
            <p className="mt-3 mb-0 text-xs text-[#888]">
              Playlist: the songs play in the streamer&apos;s browser, not in an OBS source.
            </p>
          ) : listMediaInputs ? (
            <>
              <div className="mt-4 flex flex-wrap items-center gap-2">
                <select
                  value={sourceName}
                  disabled={!connected}
                  onChange={(e) => chooseSource(e.target.value)}
                  aria-label="Show video source"
                  // OBS sources added after connecting show up as soon as the list is opened.
                  onMouseDown={() => void refreshInputs()}
                  onFocus={() => void refreshInputs()}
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
                  Source, then refresh. Window or display capture has no playback time, so it can&apos;t drive cue
                  mode.
                </p>
              )}
            </>
          ) : (
            sourceName && (
              <p className="mt-3 mb-0 text-xs text-[#888]">
                Show video: <span className="text-[#aaa]">{sourceName}</span> (the streamer picks the source)
              </p>
            )
          )}
          <p
            className={`mt-3 text-[13px] font-semibold ${media?.state === 'playing' ? 'text-[#22c55e]' : 'text-[#aaa]'}`}
          >
            {mediaLabel}
          </p>
        </section>

        {playlist && playlistPlayer && <CuePlayerPanel player={playlistPlayer} />}

        {/* ── Playback ── */}
        {connected && (sourceName || playlist) && (
          <section className={PANEL}>
            <div className="flex flex-wrap items-center justify-between gap-x-3">
              <SectionLabel>Playback</SectionLabel>
              <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1">
                <label className="flex cursor-pointer items-center gap-1.5 text-xs text-[#aaa]">
                  <input
                    type="checkbox"
                    checked={autoScene}
                    onChange={(e) => toggleAutoScene(e.target.checked)}
                    className="accent-green-500"
                  />
                  {guestObsOn ? "Switch the streamer's OBS scenes at cues" : 'Switch OBS scenes at cues'}
                </label>
                {!playlist && (
                <label className="flex cursor-pointer items-center gap-1.5 text-xs text-[#aaa]">
                  <input
                    type="checkbox"
                    checked={leadIn}
                    onChange={(e) => {
                      setLeadIn(e.target.checked);
                      storeFlag(LEAD_IN_STORAGE_KEY, e.target.checked);
                    }}
                    className="accent-green-500"
                  />
                  Jump {LEAD_IN_MS / 1000} s before the song
                </label>
                )}
              </div>
            </div>
            {autoScene && (
              <p className="m-0 mb-2 text-xs text-[#888]">
                {studioMode
                  ? 'Studio Mode is on: each cue puts its scene in Preview, then transitions. '
                  : 'Each cue with a scene switches Program when it starts. '}
                {mode === 'host'
                  ? 'Switching only happens while this page is open. Keep it visible, or add it to OBS as a Custom Browser Dock: background tabs can delay switches.'
                  : "Switching is done by the streamer's panel, so it keeps working if you close this page."}
              </p>
            )}
            {playlist && (
              <p className="m-0 mb-2 text-xs text-[#888]">
                Each song leads into the next as its Into next setting says (song list below).
                {mode === 'host'
                  ? drivingPlaylist
                    ? ' This tab plays the songs and runs the fades, so keep it open.'
                    : ' The controls here go to the control panel that plays the audio (see Player above).'
                  : " The streamer's panel plays the songs and runs the fades."}
              </p>
            )}
            {playlistStatus() && (
              <div className="mb-2 flex flex-wrap items-center gap-2">
                <p className={`m-0 flex items-center gap-1.5 text-[13px] ${playlistWait ? 'text-amber-300' : 'text-[#aaa]'}`}>
                  {playlistWait && <Hourglass size={14} />}
                  {playlistStatus()}
                </p>
                {playlistWait && (
                  <button type="button" onClick={() => runPlayback(() => mediaAction('play'))} className={PRIMARY_BUTTON}>
                    <Play size={14} />
                    {playlistWait.kind === 'hold' && breakLeadInMs > 0 ? 'Play' : 'Start now'}
                  </button>
                )}
                {playlistWait?.kind === 'gap' && (
                  <button type="button" onClick={() => runPlayback(() => mediaAction('pause'))} className={GHOST_BUTTON}>
                    <Pause size={14} />
                    Hold
                  </button>
                )}
              </div>
            )}
            <p className="m-0 mb-3 text-[13px] text-[#aaa]">
              {media?.ended && currentIndex >= 0
                ? currentIndex + 1 < cues.length
                  ? `${cues[currentIndex].blank ? 'Blank' : `Song ${numbers[currentIndex]}`} ended · Play starts ${
                      cues[currentIndex + 1].blank ? 'the next blank' : `song ${numbers[currentIndex + 1]}: ${cues[currentIndex + 1].title}`
                    }`
                  : 'Last song ended'
                : currentIndex >= 0
                ? cues[currentIndex].blank
                  ? `Blank${cues[currentIndex].title ? `: ${cues[currentIndex].title}` : ''} · overlays hidden`
                  : `Song ${numbers[currentIndex]} of ${songCount}: ${cues[currentIndex].title}`
                : cues.length > 0
                  ? 'Before the first song'
                  : 'No cue sheet loaded'}
            </p>
            <CueProgressBar
              cues={cues}
              currentIndex={currentIndex}
              cursorMs={cursor}
              playing={media?.state === 'playing'}
              ended={media?.ended === true}
              wait={playlistWait}
              numbers={numbers}
              totalMs={media?.durationMs ?? null}
            />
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
            {playlistError && <p className="mt-2 mb-0 text-xs text-red-400">{playlistError}</p>}
            {jumpNote && <p className="mt-2 mb-0 text-xs text-amber-400">{jumpNote}</p>}
            {activity && (
              <p className="mt-2 mb-0 truncate text-xs text-[#888]">
                Last: <span className="font-semibold text-[#aaa]">{activity.by}</span> · {activity.text} ·{' '}
                {formatClock(activity.at, true)}
              </p>
            )}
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
                readDropped([...e.dataTransfer.files]);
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
                    {mode === 'host'
                      ? 'Drop a cue sheet, the show video to use its chapter markers, or several song files to play as a playlist'
                      : 'Drop a cue sheet, or the show video to use its chapter markers'}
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
                    {mode === 'host' && (
                      <button type="button" onClick={() => songFilesRef.current?.click()} className={GHOST_BUTTON}>
                        <ListMusic size={14} />
                        Song files
                      </button>
                    )}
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
              <input
                ref={songFilesRef}
                type="file"
                multiple
                accept={MEDIA_FILE_ACCEPT}
                className="hidden"
                onChange={(e) => {
                  addSongFiles([...(e.target.files ?? [])].filter(isMediaFile));
                  e.target.value = '';
                }}
              />
              <p className="m-0 text-xs text-[#666]">
                Standard CUE (<code>TRACK</code> / <code>TITLE</code> / <code>PERFORMER</code> /{' '}
                <code>INDEX 01 mm:ss:ff</code>), one <code>mm:ss Artist - Title</code> per line (<code>mm:ss -</code> for a
                blank), or an MP4 / MOV /
                MKV / WebM with chapters. Only the video&apos;s chapter list is read; the file stays on this computer.
                {mode === 'host' &&
                  ' Song files (one per song) play one after another in this browser, in the order you set.'}
              </p>
            </div>
          ) : (
            <div>
              <p className="m-0 mb-2 text-[13px] text-[#aaa]">
                <strong className="text-white">{draft.label}</strong> · {draftSongCount}{' '}
                {draftSongCount === 1 ? 'song' : 'songs'}
                {draftBlankCount > 0 && ` · ${draftBlankCount} ${draftBlankCount === 1 ? 'blank' : 'blanks'}`}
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
              <div className="mb-3">
                <ModeSwitch mode={viewMode} playerCount={draft.players.length} onChange={setViewMode} />
              </div>
              {draftSongCount > 1 && viewMode === 'cue' && (
                <ApplyToAllBar
                  count={draftSongCount}
                  disabled={false}
                  onApply={(fields) => {
                    // Only the draft changes; nothing reaches OBS until the draft is saved.
                    setDraft({ ...draft, rows: applyBulk(draft.rows, fields) });
                    return true;
                  }}
                />
              )}
              {viewMode === 'cue' && draftIsPlaylist ? (
                <CuePlaylistEditor
                  rows={draft.rows}
                  folderPicker={playlistPlayer && <MusicFolderPicker folder={playlistPlayer.folder} />}
                  missing={draftMissing}
                  reading={readingRows}
                  scenes={scenes}
                  scenesKnown={connected}
                  onChange={(rows) => setDraft((d) => d && { ...d, rows })}
                  onAddFiles={mode === 'host' ? addSongFiles : undefined}
                  masterVolume={playlistPlayer?.volume}
                />
              ) : viewMode === 'cue' ? (
                <CueSheetEditor
                  rows={draft.rows}
                  durationMs={draft.videoDurationMs ?? media?.durationMs ?? null}
                  scenes={scenes}
                  scenesKnown={connected}
                  getVideoMs={media && media.state !== 'stopped' ? () => mediaCursorNow(mediaRef.current ?? media) : null}
                  onChange={(rows) => setDraft({ ...draft, rows })}
                />
              ) : (
                <CueLineupEditor
                  rows={draft.rows}
                  players={draft.players}
                  onChange={({ rows, players }) => setDraft({ ...draft, rows, players })}
                />
              )}
              {draftLineupProblem && <p className="m-0 mb-3 text-xs text-red-400">{draftLineupProblem}</p>}
              <p className="m-0 mb-3 text-xs text-[#888]">
                {draft.origin === 'live'
                  ? 'Saving updates the overlays immediately.'
                  : 'Using this replaces the current cue sheet, and the overlays switch to it immediately. Artwork URLs and scenes are kept for songs that are still in the list.'}
                {draftIsPlaylist &&
                  mode === 'host' &&
                  ' Songs marked as not in the music folder can’t play until the file is there.'}
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={!connected || !draftSavable}
                  onClick={saveDraft}
                  className={PRIMARY_BUTTON}
                >
                  <Check size={14} />
                  {draft.origin === 'live' ? 'Save changes' : draftIsPlaylist ? 'Use this playlist' : 'Use this cue sheet'}
                </button>
                <button type="button" onClick={() => setDraft(null)} className={GHOST_BUTTON}>
                  <X size={14} />
                  Cancel
                </button>
                {/* Downloads the draft as it stands, without saving it to OBS. */}
                <ExportMenu
                  name={draft.name}
                  cues={draftResult?.cues ?? NO_CUES}
                  players={draftPlayers}
                  playlist={draftIsPlaylist}
                  disabled={!draftSavable || !draftResult}
                  className="sm:ml-auto"
                />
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
              <SectionLabel>
                Songs · {songCount}
                {songCount < cues.length && ` · ${cues.length - songCount} ${cues.length - songCount === 1 ? 'blank' : 'blanks'}`}
              </SectionLabel>
              <div className="flex flex-wrap gap-2">
                <ModeSwitch mode={viewMode} playerCount={players.length} onChange={setViewMode} />
                <button type="button" disabled={draft !== null} onClick={editLiveShow} className={GHOST_BUTTON}>
                  <Pencil size={14} />
                  Edit
                </button>
                {show && (
                  <ExportMenu name={show.name} cues={show.cues} players={show.players} playlist={playlist} />
                )}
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
                Finish editing the cue sheet first: the song list is locked until you save or cancel.
              </p>
            )}
            {viewMode === 'cue' ? (
              <p className="m-0 mb-3 text-xs text-[#888]">
                Paste an image URL per song; it saves when you leave the field. Images load from the internet during
                the show. Hosts that block cross-origin requests still show the art, but the card glow falls back to
                blue.
              </p>
            ) : (
              <p className="m-0 mb-3 text-xs text-[#888]">
                Pick or type each player&apos;s role; it saves when you leave the field. Add, rename or reorder players
                with Edit. The lineup isn&apos;t shown on the overlays.
              </p>
            )}
            {viewMode === 'cue' && songCount > 1 && (
              <ApplyToAllBar count={songCount} disabled={!connected || draft !== null} onApply={applyToLiveShow} />
            )}
            {viewMode === 'lineup' && players.length === 0 ? (
              <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed border-[#2a2a2a] px-4 py-6 text-center">
                <p className="m-0 text-[13px] text-[#aaa]">No players yet</p>
                <button type="button" disabled={draft !== null} onClick={editLiveShow} className={GHOST_BUTTON}>
                  <UserPlus size={14} />
                  Add players
                </button>
              </div>
            ) : (
            <div className={viewMode === 'lineup' ? 'overflow-x-auto' : undefined}>
            <RoleDatalist id={LIVE_ROLES_LIST_ID} options={liveRoleOptions} />
            <ol className={SONG_LIST[viewMode]}>
              {viewMode === 'lineup' && (
                // Player names, lined up over the role columns (rows have p-2.5 plus a 1px border).
                <li aria-hidden="true" className="flex gap-x-3 px-[11px] text-[11px] font-semibold text-[#888]">
                  <span className="flex-1" />
                  <span className="flex gap-1.5">
                    {players.map((p) => (
                      <span key={p.id} className={`${ROLE_COLUMN} truncate`} title={p.name}>
                        {p.name}
                      </span>
                    ))}
                  </span>
                </li>
              )}
              {cues.map((cue, i) => {
                const isCurrent = i === currentIndex;
                const label = cue.blank ? cue.title || 'Blank' : cue.title;
                return (
                  <li
                    key={cue.trackNumber}
                    className={`${SONG_ROW_LAYOUT[viewMode]} ${
                      isCurrent
                        ? 'border-green-500/40 bg-green-500/[0.06]'
                        : cue.blank
                          ? 'border-dashed border-[#3a3a3a] bg-[#161616]'
                          : 'border-[#2a2a2a] bg-[#1e1e1e]'
                    }`}
                  >
                    <button
                      type="button"
                      disabled={!canControl}
                      onClick={() => confirm(`jump-${cue.trackNumber}`, () => jumpTo(i))}
                      aria-label={`Jump to ${label}`}
                      title={leadInMs ? `Jump to ${LEAD_IN_MS / 1000} s before this ${cue.blank ? 'blank' : 'song'}` : `Jump to this ${cue.blank ? 'blank' : 'song'}`}
                      className={armed === `jump-${cue.trackNumber}` ? JUMP_ARMED : JUMP_IDLE}
                    >
                      <Play size={14} />
                      {armed === `jump-${cue.trackNumber}` && 'Jump?'}
                    </button>
                    <span className="flex w-6 shrink-0 text-xs text-[#666]">
                      {cue.blank ? <EyeOff size={13} aria-label="Blank" /> : numbers[i]}
                    </span>
                    <span className="w-14 shrink-0 font-mono text-xs text-[#888]">{formatCueTime(cue.startMs)}</span>
                    <div className="flex min-w-[160px] flex-1 flex-col">
                      <span className={`truncate text-[13px] font-semibold ${cue.blank ? 'text-[#888] italic' : 'text-white'}`}>
                        {label}
                      </span>
                      <span className="truncate text-xs text-[#aaa]">
                        {cue.blank ? 'Hidden on the overlays' : cue.artist || '—'}
                      </span>
                      {isCurrent && nextCue && cursor !== null && (
                        <span className="text-[11px] text-green-400">
                          {cue.blank ? 'Now in blank' : 'Now playing'} · next in {formatCueTime(nextCue.startMs - cursor)}
                        </span>
                      )}
                      {isCurrent && !nextCue && (
                        <span className="text-[11px] text-green-400">
                          {cue.blank ? 'Now in blank · last cue' : 'Now playing · last song'}
                        </span>
                      )}
                    </div>
                    {viewMode === 'cue' ? (
                      <>
                        <div className="flex w-full min-w-0 sm:w-auto sm:flex-[1.3]">
                          {!cue.blank && (
                            <ArtworkInput
                              cue={cue}
                              disabled={!connected || draft !== null}
                              onSave={(artUrl) => saveArtwork(cue.trackNumber, artUrl)}
                            />
                          )}
                        </div>
                        <SceneSelect
                          value={cue.scene}
                          scenes={scenes}
                          scenesKnown={connected}
                          disabled={!connected || draft !== null}
                          label={guestObsOn ? `Streamer's OBS scene for ${label}` : `OBS scene for ${label}`}
                          emptyLabel={guestObsOn ? 'Streamer: no change' : undefined}
                          className="w-full sm:w-[160px] sm:shrink-0"
                          onChange={(scene) => saveScene(cue.trackNumber, scene)}
                        />
                        {guestObs && guestObsOn && (
                          <SceneSelect
                            value={guestObs.sceneFor(cues, i)}
                            scenes={guestObs.scenes}
                            scenesKnown={guestObs.status === 'connected'}
                            disabled={guestObs.status !== 'connected'}
                            label={`Your OBS scene for ${label}`}
                            emptyLabel="Your OBS: no change"
                            className="w-full sm:w-[160px] sm:shrink-0"
                            onChange={(scene) => guestObs.setSceneFor(cues, i, scene)}
                          />
                        )}
                        {playlist && isBreakCue(cue) && (
                          <div className="w-full sm:pl-[86px]">
                            <BreakLengthField
                              valueMs={cue.breakMs ?? null}
                              isLast={i === cues.length - 1}
                              label={label}
                              disabled={!connected || draft !== null}
                              onChange={(ms) => saveBreakLength(cue.trackNumber, ms)}
                            />
                          </div>
                        )}
                        {playlist && cue.file && (
                          <div className="w-full sm:pl-[86px]">
                            <SongVolumeField
                              value={cue.volume}
                              onChange={(volume) => saveSongVolume(cue.trackNumber, volume)}
                              label={label}
                              masterVolume={playlistPlayer?.volume}
                              disabled={!connected || draft !== null}
                            />
                          </div>
                        )}
                        {playlist && !isBreakCue(cue) && isBreakCue(cues[i + 1]) && (
                          <div className="w-full text-[11px] text-[#666] sm:pl-[86px]">
                            Plays to its end, then the music stops for the blank below
                          </div>
                        )}
                        {playlist && !isBreakCue(cue) && i < cues.length - 1 && !isBreakCue(cues[i + 1]) && (
                          <div className="w-full sm:pl-[86px]">
                            <CueTransitionPicker
                              value={cue.next ?? DEFAULT_TRANSITION}
                              onChange={(t) => saveTransition(cue.trackNumber, t)}
                              label={label}
                              disabled={!connected || draft !== null}
                            />
                          </div>
                        )}
                      </>
                    ) : (
                      <div className="flex gap-1.5">
                        {players.map((p) => (
                          <div key={p.id} className={ROLE_COLUMN}>
                            <LiveRoleInput
                              role={cue.roles[p.id] ?? ''}
                              list={LIVE_ROLES_LIST_ID}
                              label={`${p.name}'s role in ${label}`}
                              disabled={!connected || draft !== null}
                              onSave={(role) => saveRole(cue.trackNumber, p.id, role)}
                            />
                          </div>
                        ))}
                      </div>
                    )}
                  </li>
                );
              })}
            </ol>
            </div>
            )}
          </section>
        )}

        {children}
      </div>
    </div>
  );
}

// ── Streamer's panel: OBS connection, overlay URLs, remote helpers ───────────

function ObsConnectionForm({
  conn,
  onConnect,
  error,
}: {
  readonly conn: ObsConnection;
  readonly onConnect: (conn: ObsConnection) => void;
  readonly error: string | null;
}) {
  const [portDraft, setPortDraft] = useState(String(conn.port));
  const [passwordDraft, setPasswordDraft] = useState(conn.password);

  function applyConnection() {
    const port = Number(portDraft);
    const next = {
      port: Number.isInteger(port) && port > 0 && port < 65536 ? port : DEFAULT_OBS_PORT,
      password: passwordDraft,
    };
    setPortDraft(String(next.port));
    onConnect(next);
  }

  return (
    <>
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
    </>
  );
}

function OverlayUrlsSection({ conn }: { readonly conn: ObsConnection }) {
  return (
    <section className={PANEL}>
      <SectionLabel>OBS browser source URLs</SectionLabel>
      <div className="flex flex-col gap-2">
        {CUE_OVERLAYS.map(({ label, path }) => (
          <CopyField key={label} label={label} value={buildOverlayUrl(window.location.origin, path, conn)} />
        ))}
      </div>
      <p className="mt-2 text-xs text-[#888]">
        The OBS port and password ride after the <code>#</code>, which browsers never send to the website, so they
        stay on this machine. Add <code>&amp;style=compact</code> or <code>&amp;style=overlay</code> before the{' '}
        <code>#</code> for the other Now Playing looks.
      </p>
    </section>
  );
}

function RemoteHelpersSection({
  host,
  connected,
}: {
  readonly host: UseCueRoomHostResult;
  readonly connected: boolean;
}) {
  const { room, channelStatus, helpers, createRoom, revokeRoom } = host;
  const [hours, setHours] = useState<number>(12);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    action()
      .catch((err: unknown) => setError(err instanceof Error ? err.message : 'OBS rejected the change'))
      .finally(() => setBusy(false));
  }

  if (!supabaseConfigured) {
    return (
      <section className={PANEL}>
        <SectionLabel>Remote helpers</SectionLabel>
        <p className="m-0 text-xs text-[#888]">
          Inviting a helper needs the Supabase settings (<code>VITE_SUPABASE_URL</code>,{' '}
          <code>VITE_SUPABASE_PUBLISHABLE_KEY</code>). Open this panel on the deployed site, or add them to{' '}
          <code>.env</code>.
        </p>
      </section>
    );
  }

  return (
    <section className={PANEL}>
      <SectionLabel>Remote helpers</SectionLabel>
      {room ? (
        <>
          <CopyField label="Invite link" value={buildInviteUrl(window.location.origin, room.roomId)} />
          <p className="mt-2 mb-0 text-xs text-[#aaa]">
            {helpers.length > 0 ? (
              <>
                <span className="text-green-400">Connected:</span> {helpers.join(', ')}
              </>
            ) : (
              'No helpers connected'
            )}{' '}
            · expires at {formatClock(room.expiresAt)}
          </p>
          {channelStatus === 'error' && (
            <p className="mt-2 mb-0 text-xs text-red-400">
              Can&apos;t reach Supabase Realtime, so helpers can&apos;t reach this panel. Check the internet
              connection.
            </p>
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              disabled={!connected || busy}
              onClick={() => {
                if (window.confirm('Make a new link? The current link stops working right away.')) {
                  run(() => createRoom(hours));
                }
              }}
              className={GHOST_BUTTON}
            >
              <RefreshCw size={14} />
              New link
            </button>
            <button
              type="button"
              disabled={!connected || busy}
              onClick={() => {
                if (window.confirm('Revoke the invite? Helpers lose control right away.')) run(revokeRoom);
              }}
              className={DANGER_BUTTON}
            >
              <X size={14} />
              Revoke
            </button>
          </div>
        </>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={hours}
            onChange={(e) => setHours(Number(e.target.value))}
            aria-label="Invite valid for"
            className={`${FIELD} w-[130px]`}
          >
            {ROOM_DURATIONS_HOURS.map((h) => (
              <option key={h} value={h}>
                Valid {h} h
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={!connected || busy}
            onClick={() => run(() => createRoom(hours))}
            className={PRIMARY_BUTTON}
          >
            <Link size={14} />
            Create invite link
          </button>
        </div>
      )}
      {error && <p className="mt-2 mb-0 text-xs text-red-400">{error}</p>}
      <p className="mt-2 mb-0 text-xs text-[#888]">
        Anyone with the link can control playback and edit the cue sheet until it expires, so send it privately.
        Helpers&apos; actions go through this panel: keep it (or the OBS dock) open.
      </p>
    </section>
  );
}

function LocalCueControl() {
  const [conn, setConn] = useState<ObsConnection>(loadConnection);
  const [renamedScene, setRenamedScene] = useState<SceneRename | null>(null);
  const obs = useObs(conn, {
    scenes: true,
    room: true,
    subtitles: true,
    drivePlaylist: true,
    heal: true,
    onSceneRenamed: followSceneRename,
  });
  const [autoScene, setAutoScene] = useState(() => loadFlag(AUTO_SCENE_STORAGE_KEY, false));
  const changeAutoScene = useCallback((on: boolean) => {
    setAutoScene(on);
    storeFlag(AUTO_SCENE_STORAGE_KEY, on);
  }, []);
  const host = useCueRoomHost({ obs, autoScene, setAutoScene: changeAutoScene });

  // A function declaration so useObs can take it above; it only runs on OBS events,
  // after this render's `obs` exists.
  function followSceneRename(from: string, to: string) {
    setRenamedScene((prev) => ({ from, to, seq: (prev?.seq ?? 0) + 1 }));
    const show = obs.show;
    if (show?.cues.some((c) => c.scene === from)) {
      obs
        .saveShow({ ...show, cues: show.cues.map((c) => (c.scene === from ? { ...c, scene: to } : c)) })
        .catch((err: unknown) => console.error('[CueControl] following a scene rename failed:', err));
    }
  }

  return (
    <CueControlPanel
      mode="host"
      source={host.source}
      connection={
        <ObsConnectionForm
          conn={conn}
          error={obs.error}
          onConnect={(next) => {
            storeConnection(next);
            setConn(next);
          }}
        />
      }
      listMediaInputs={obs.listMediaInputs}
      autoScene={autoScene}
      onAutoSceneChange={host.changeAutoScene}
      activity={host.activity}
      renamedScene={renamedScene}
      playlistPlayer={obs.playlistPlayer}
      playlistError={obs.playlistError}
      playlistWait={obs.playlistWait}
      drivingPlaylist={obs.drivingPlaylist}
    >
      <RemoteHelpersSection host={host} connected={obs.status === 'connected'} />
      <OverlayUrlsSection conn={conn} />
      {/* A video show has one subtitle file for the video; a playlist has one per song, read from the music folder. */}
      <CueSubtitlesSection
        conn={conn}
        connected={obs.status === 'connected'}
        sourceName={obs.show?.sourceName ?? ''}
        media={obs.media}
        subtitles={obs.subtitles}
        saveSubtitles={obs.saveSubtitles}
        playlist={
          isPlaylistShow(obs.show) && obs.show
            ? { cues: obs.show.cues, folder: obs.playlistPlayer.folder }
            : undefined
        }
      />
    </CueControlPanel>
  );
}

// ── Helper's panel (opened from an invite link) ──────────────────────────────

function loadHelperName(): string {
  try {
    return localStorage.getItem(HELPER_NAME_STORAGE_KEY) ?? '';
  } catch {
    return '';
  }
}

function storeHelperName(name: string) {
  try {
    localStorage.setItem(HELPER_NAME_STORAGE_KEY, name);
  } catch {
    // Not remembering it is fine.
  }
}

function HelperNameForm({ initial, onSubmit }: { readonly initial: string; readonly onSubmit: (name: string) => void }) {
  const [name, setName] = useState(initial);
  const trimmed = name.trim();
  return (
    <div className="flex min-h-screen items-center justify-center bg-[#111] p-4 text-white">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (trimmed) onSubmit(trimmed.slice(0, 40));
        }}
        className="flex w-full max-w-[340px] flex-col gap-3 rounded-xl border border-[#2a2a2a] bg-[#161616] p-6"
      >
        <div className="text-[15px] font-semibold">Join as a helper</div>
        <p className="m-0 text-[13px] text-[#888]">
          You&apos;ve been invited to run the show&apos;s cues. Your name is shown to the streamer next to what you
          do.
        </p>
        <input
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={40}
          placeholder="Your name"
          aria-label="Your name"
          className={FIELD}
        />
        <button type="submit" disabled={!trimmed} className={PRIMARY_BUTTON}>
          <Check size={14} />
          Join
        </button>
      </form>
    </div>
  );
}

function RemoteCueSession({
  roomId,
  name,
  onChangeName,
}: {
  readonly roomId: string;
  readonly name: string;
  readonly onChangeName: () => void;
}) {
  const client = useCueRoomClient(roomId, name);
  const { source, hostOnline, expiresAt } = client;
  const connected = source.status === 'connected';
  const guestObs = useGuestObsScenes(source.media, source.show?.cues ?? NO_CUES);
  return (
    <CueControlPanel
      mode="helper"
      source={source}
      connection={
        <>
          <SectionLabel>Remote control</SectionLabel>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-[13px] text-[#aaa]">
            <span>
              Helping as <strong className="text-white">{name}</strong>
            </span>
            <button type="button" onClick={onChangeName} className={GHOST_BUTTON}>
              <UserPen size={14} />
              Change name
            </button>
          </div>
          {source.error ? (
            <p className="mt-2 mb-0 text-xs text-red-400">{source.error}</p>
          ) : (
            <p className="mt-2 mb-0 text-xs text-[#888]">
              {hostOnline ? "The streamer's panel is online" : 'Waiting for the streamer’s panel…'}
              {expiresAt ? ` · invite expires at ${formatClock(expiresAt)}` : ''}. Everything you do here happens on
              the live stream.
            </p>
          )}
        </>
      }
      listMediaInputs={client.listMediaInputs}
      autoScene={client.autoScene}
      onAutoSceneChange={client.setAutoScene}
      activity={client.activity}
      guestObs={guestObs}
    >
      <GuestObsSection guest={guestObs} />
      {/* A video show's loading line is the Subtitles section's, below. */}
      {connected && (!client.subtitlesLoading || isPlaylistShow(source.show)) && (
        <GuestSubtitlesSection
          roomId={roomId}
          subtitles={client.subtitles}
          loading={client.subtitlesLoading}
          cues={source.show?.cues}
        />
      )}
      {/* Playlist subtitles come from the streamer's music folder, so only their panel manages them. */}
      {client.subtitlesLoading && !isPlaylistShow(source.show) ? (
        <section className={PANEL}>
          <SectionLabel>Subtitles</SectionLabel>
          <p className="m-0 flex items-center gap-2 text-[13px] text-[#888]">
            <LoaderCircle size={14} className="animate-spin" />
            Loading the subtitles from the streamer&apos;s OBS…
          </p>
        </section>
      ) : (
        connected && !isPlaylistShow(source.show) && (
          <CueSubtitlesSection
            connected={connected}
            sourceName={source.show?.sourceName ?? ''}
            media={source.media}
            subtitles={client.subtitles}
            saveSubtitles={client.saveSubtitles}
          />
        )
      )}
    </CueControlPanel>
  );
}

function RemoteCueControl({ roomId }: { readonly roomId: string }) {
  const [name, setName] = useState(loadHelperName);
  const [editingName, setEditingName] = useState(() => !loadHelperName());
  if (editingName) {
    return (
      <HelperNameForm
        initial={name}
        onSubmit={(next) => {
          storeHelperName(next);
          setName(next);
          setEditingName(false);
        }}
      />
    );
  }
  return <RemoteCueSession roomId={roomId} name={name} onChangeName={() => setEditingName(true)} />;
}

/** `/cue/control`: the streamer's panel, or a helper's when opened from an invite link (`#room=…`). */
export function CueControl() {
  const [roomId] = useState(() => readRoomFromHash());
  return roomId ? <RemoteCueControl roomId={roomId} /> : <LocalCueControl />;
}
