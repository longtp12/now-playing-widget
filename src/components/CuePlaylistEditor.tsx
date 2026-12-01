import { useRef, useState, type ReactNode } from 'react';
import { EyeOff, GripVertical, ListMusic, LoaderCircle, Timer, Trash2 } from 'lucide-react';
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  DEFAULT_TRANSITION,
  MAX_BREAK_MS,
  formatCueTime,
  newDraftRow,
  playlistDurationMs,
  playlistRowsToCues,
  songNumbers,
  type CueDraftRow,
} from '../lib/cueSheet';
import type { CueTransition } from '../types/cue';
import { CueTransitionPicker } from './CueTransitionPicker';
import { SongVolumeField } from './SongVolumeField';
import { MEDIA_FILE_ACCEPT, isMediaFile } from '../lib/videoChapters';
import { FIELD, FIELD_BASE, GHOST_BUTTON, SceneSelect } from './cuePanelUi';

// Drag handle | artist | title | length | scene | buttons; the file path runs under them.
// Mobile stacks artist, title and scene under each other.
const PLAYLIST_GRID =
  'grid grid-cols-[20px_minmax(0,1fr)_68px] gap-x-2 sm:grid-cols-[20px_minmax(0,1fr)_minmax(0,1fr)_52px_150px_68px]';

const ROW_ICON_BUTTON = 'flex size-8 cursor-pointer items-center justify-center rounded-md border bg-transparent';
const BLANK_TOGGLE_ON = `${ROW_ICON_BUTTON} border-amber-400/40 text-amber-300`;
const BLANK_TOGGLE_OFF = `${ROW_ICON_BUTTON} border-transparent text-[#888] hover:text-white`;

interface PlaylistRowProps {
  readonly row: CueDraftRow;
  readonly index: number;
  readonly songNumber: number | null;
  readonly problem: string | undefined;
  readonly reading: boolean;
  readonly scenes: string[];
  readonly scenesKnown: boolean;
  /** The last row has no song after it, so no transition. */
  readonly isLast: boolean;
  /** The row after this one is a blank with no file: the music stops there whatever the transition. */
  readonly beforeBreak: boolean;
  /** The file isn't in the music folder. */
  readonly missing: boolean;
  readonly onUpdate: (fields: Partial<CueDraftRow>) => void;
  readonly onRemove: () => void;
  /** Where a song's own fader starts when it's turned on. */
  readonly masterVolume: number | undefined;
}

function SortablePlaylistRow({
  row,
  index: i,
  songNumber,
  problem,
  reading,
  scenes,
  scenesKnown,
  isLast,
  beforeBreak,
  missing,
  onUpdate,
  onRemove,
  masterVolume,
}: PlaylistRowProps) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({
    id: row.id,
  });
  const durationMs = row.file?.durationMs ?? null;
  // A blank with no file is a break: the music stops and waits for Play.
  const isBreak = row.blank && !row.file?.path.trim();
  const length = isBreak ? (
    row.breakMs ? formatCueTime(row.breakMs) : '–'
  ) : reading ? (
    <LoaderCircle size={13} className="animate-spin" aria-label="Reading the file" />
  ) : durationMs !== null ? (
    formatCueTime(durationMs)
  ) : (
    '?'
  );

  let rowColors = row.blank ? 'border-dashed border-[#3a3a3a] bg-[#161616]' : 'border-[#2a2a2a] bg-[#1e1e1e]';
  if (isDragging) rowColors = 'relative z-10 border-[#555] bg-[#242424] shadow-[0_8px_24px_rgba(0,0,0,0.6)]';

  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={`${PLAYLIST_GRID} gap-y-1.5 rounded-md border p-2 ${rowColors}`}
    >
      <button
        type="button"
        ref={setActivatorNodeRef}
        {...attributes}
        {...listeners}
        aria-label={`Move row ${i + 1}`}
        title="Drag to change the play order"
        className="col-start-1 row-start-1 flex h-8 cursor-grab touch-none items-center justify-center rounded border-none bg-transparent p-0 text-[#555] hover:text-[#aaa] active:cursor-grabbing"
      >
        <GripVertical size={14} />
      </button>
      {row.blank ? (
        <input
          value={row.title}
          onChange={(e) => onUpdate({ title: e.target.value })}
          placeholder={isBreak ? 'Blank: hidden on the overlays. Label (optional), e.g. MC' : 'Blank: plays, but hidden on the overlays. Label (optional)'}
          aria-label={`Blank label, row ${i + 1}`}
          className={`${FIELD_BASE} col-start-2 row-start-1 w-full text-[13px] text-[#aaa] italic sm:col-span-2`}
        />
      ) : (
        <>
          <input
            value={row.artist}
            onChange={(e) => onUpdate({ artist: e.target.value })}
            placeholder={songNumber ? `Artist (song ${songNumber})` : 'Artist'}
            aria-label={`Artist, row ${i + 1}`}
            className={`${FIELD} col-start-2 row-start-1 w-full`}
          />
          <input
            value={row.title}
            onChange={(e) => onUpdate({ title: e.target.value })}
            placeholder="Title"
            aria-label={`Title, row ${i + 1}`}
            className={`${FIELD} col-start-2 row-start-2 w-full sm:col-start-3 sm:row-start-1`}
          />
        </>
      )}
      <span
        className="col-start-4 row-start-1 hidden items-center justify-end font-mono text-xs text-[#888] sm:flex"
        title="Length of the file"
      >
        {length}
      </span>
      <SceneSelect
        value={row.scene}
        scenes={scenes}
        scenesKnown={scenesKnown}
        disabled={false}
        label={`OBS scene, row ${i + 1}`}
        className={`col-start-2 w-full sm:col-start-5 sm:row-start-1 ${row.blank ? 'row-start-2' : 'row-start-3'}`}
        onChange={(scene) => onUpdate({ scene })}
      />
      <div className="col-start-3 row-start-1 flex gap-1 sm:col-start-6">
        <button
          type="button"
          onClick={() => onUpdate({ blank: !row.blank })}
          aria-label={row.blank ? `Make row ${i + 1} a song` : `Make row ${i + 1} a blank`}
          aria-pressed={row.blank}
          title={
            row.blank
              ? 'Blank: the file plays but the overlays hide it. Click to make it a song'
              : 'Make this a blank (an MC or intermission clip: it plays, the overlays hide it)'
          }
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
      <div className="col-span-2 col-start-2 flex items-center gap-2 sm:col-span-4">
        <input
          value={row.file?.path ?? ''}
          onChange={(e) => onUpdate({ file: { path: e.target.value, durationMs } })}
          placeholder={
            row.blank
              ? 'Optional: a clip to play under it. Empty: the music stops until Play'
              : 'File name in the music folder, e.g. Set 1/01 Intro.mp3'
          }
          aria-label={`File in the music folder, row ${i + 1}`}
          title={missing ? 'Not in the music folder' : undefined}
          spellCheck={false}
          className={`${FIELD_BASE} w-full py-1 font-mono text-[11px] ${missing ? 'text-amber-300 ring-1 ring-amber-400/60' : 'text-[#888]'}`}
        />
        <span className="flex w-10 shrink-0 justify-end font-mono text-xs text-[#888] sm:hidden">{length}</span>
      </div>
      <div className="col-span-2 col-start-2 flex flex-wrap items-center gap-x-4 gap-y-1.5 sm:col-span-4">
        {!isBreak && (
          <SongVolumeField
            value={row.volume}
            onChange={(volume) => onUpdate({ volume })}
            label={row.title || `row ${i + 1}`}
            masterVolume={masterVolume}
          />
        )}
        {isBreak ? (
          <BreakLengthField
            valueMs={row.breakMs ?? null}
            isLast={isLast}
            label={row.title || `row ${i + 1}`}
            onChange={(breakMs) => onUpdate({ breakMs })}
          />
        ) : isLast ? (
          <span className="text-[11px] text-[#666]">Last song: the set ends here</span>
        ) : beforeBreak ? (
          <span className="text-[11px] text-[#666]">Plays to its end, then the music stops for the blank below</span>
        ) : (
          <CueTransitionPicker
            value={row.next ?? DEFAULT_TRANSITION}
            onChange={(next) => onUpdate({ next })}
            label={row.title || `row ${i + 1}`}
          />
        )}
      </div>
      {problem && !reading && <p className="col-span-full m-0 text-xs text-red-400">{problem}</p>}
      {!problem && missing && (
        <p className="col-span-full m-0 text-xs text-amber-300">Not in the music folder: this song can&apos;t play.</p>
      )}
    </li>
  );
}

/**
 * How long a blank with no file lasts: seconds of silence before the next song starts by
 * itself, or empty to wait for Play. Commits when it loses focus or on Enter.
 */
export function BreakLengthField({
  valueMs,
  isLast,
  label,
  onChange,
  disabled = false,
}: {
  readonly valueMs: number | null;
  readonly isLast: boolean;
  /** Names the blank, for screen readers. */
  readonly label: string;
  readonly onChange: (breakMs: number | undefined) => void;
  readonly disabled?: boolean;
}) {
  function commit(text: string) {
    const seconds = Number(text);
    const ms = text.trim() && Number.isFinite(seconds) && seconds > 0 ? Math.min(Math.round(seconds * 1000), MAX_BREAK_MS) : undefined;
    if (ms !== (valueMs ?? undefined)) onChange(ms);
  }

  let hint = 'Empty: the music stops here until you press Play';
  if (valueMs) hint = isLast ? 'of silence, then the set ends' : 'of silence, then the next song starts by itself';

  return (
    <label className="flex items-center gap-1.5 text-[11px] text-[#666]">
      <Timer size={14} className="shrink-0" aria-hidden="true" />
      <input
        // Remounts when the stored value changes, so the field shows it again.
        key={valueMs ?? 'none'}
        type="number"
        min={0}
        step={1}
        defaultValue={valueMs ? valueMs / 1000 : ''}
        placeholder="–"
        disabled={disabled}
        onBlur={(e) => commit(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit(e.currentTarget.value);
        }}
        aria-label={`Length in seconds, ${label}`}
        className={`${FIELD_BASE} w-16 py-1 text-xs text-white`}
      />
      <span>{valueMs ? `s ${hint}` : `s · ${hint}`}</span>
    </label>
  );
}

export interface CuePlaylistEditorProps {
  readonly rows: CueDraftRow[];
  /** The streamer's music folder picker, shown above the list. */
  readonly folderPicker?: ReactNode;
  /** Paths that aren't in the music folder. */
  readonly missing?: ReadonlySet<string>;
  /** Row ids whose files are still being read. */
  readonly reading: ReadonlySet<string>;
  readonly scenes: string[];
  readonly scenesKnown: boolean;
  readonly onChange: (rows: CueDraftRow[]) => void;
  /**
   * Adds song files to the end of the list. Missing on a helper's panel: a helper's
   * browser can't see the streamer's music folder.
   */
  readonly onAddFiles?: (files: File[]) => void;
  /** The player's master volume, where a song's own fader starts when it's turned on. */
  readonly masterVolume?: number;
}

/**
 * Editor for a playlist show: one song file per row, played top to bottom. Dragging a
 * row moves the file with its song, and the start times follow from the order.
 */
export function CuePlaylistEditor({
  rows,
  folderPicker,
  missing,
  reading,
  scenes,
  scenesKnown,
  onChange,
  onAddFiles,
  masterVolume,
}: CuePlaylistEditorProps) {
  const { problems, cues } = playlistRowsToCues(rows);
  const [allNext, setAllNext] = useState<CueTransition>(DEFAULT_TRANSITION);
  const numbers = songNumbers(rows);
  const totalMs = playlistDurationMs(cues);
  const fileCount = cues.filter((c) => c.file).length;
  const breakCount = cues.length - fileCount;
  const fileRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  // Same sensors as the cue sheet editor: a 5 px drag with the mouse, a short hold on touch.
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
    onChange(arrayMove(rows, from, to));
  }

  function update(id: string, fields: Partial<CueDraftRow>) {
    onChange(rows.map((row) => (row.id === id ? { ...row, ...fields } : row)));
  }

  function addFiles(list: FileList | null) {
    const files = [...(list ?? [])].filter(isMediaFile);
    if (files.length > 0) onAddFiles?.(files);
  }

  return (
    <div>
      {folderPicker && <div className="mb-3">{folderPicker}</div>}
      {rows.length > 1 && (
        <div className="mb-3 flex flex-wrap items-center gap-2 rounded-md border border-[#2a2a2a] bg-[#111] p-2">
          <span className="text-xs text-[#888]">Every song into the next:</span>
          <CueTransitionPicker
            value={allNext}
            onChange={setAllNext}
            label="every song"
          />
          <button
            type="button"
            onClick={() => onChange(rows.map((row) => ({ ...row, next: allNext })))}
            className={GHOST_BUTTON}
          >
            Apply to all
          </button>
          <span className="w-full text-[11px] text-[#666]">
            Then set the exceptions per song, such as a Hold before a mid-set break.
          </span>
        </div>
      )}
      {/* px matches a row's p-2 plus its 1px border, so the labels line up with the inputs. */}
      <div className={`${PLAYLIST_GRID} mb-1 hidden px-[9px] text-[11px] font-semibold text-[#666] sm:grid`}>
        <span />
        <span>Artist</span>
        <span>Title</span>
        <span className="text-right">Length</span>
        <span>Scene</span>
      </div>
      <DndContext sensors={sensors} onDragEnd={handleDragEnd}>
        <SortableContext items={rows.map((r) => r.id)} strategy={verticalListSortingStrategy}>
          <ol className="m-0 mb-3 flex max-h-[480px] list-none flex-col gap-1.5 overflow-y-auto p-0">
            {rows.map((row, i) => (
              <SortablePlaylistRow
                key={row.id}
                row={row}
                index={i}
                songNumber={numbers[i]}
                problem={problems.get(row.id)}
                reading={reading.has(row.id)}
                scenes={scenes}
                scenesKnown={scenesKnown}
                isLast={i === rows.length - 1}
                beforeBreak={Boolean(rows[i + 1]?.blank && !rows[i + 1].file?.path.trim())}
                missing={Boolean(row.file?.path && missing?.has(row.file.path))}
                onUpdate={(fields) => update(row.id, fields)}
                onRemove={() => onChange(rows.filter((r) => r.id !== row.id))}
                masterVolume={masterVolume}
              />
            ))}
          </ol>
        </SortableContext>
      </DndContext>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        {onAddFiles && (
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              addFiles(e.dataTransfer.files);
            }}
            className={`flex items-center gap-2 rounded-md border border-dashed p-1 pr-3 ${
              dragging ? 'border-white/40 bg-white/[0.04]' : 'border-[#2a2a2a] bg-transparent'
            }`}
          >
            <button type="button" onClick={() => fileRef.current?.click()} className={GHOST_BUTTON}>
              <ListMusic size={14} />
              Add files
            </button>
            <span className="text-xs text-[#666]">or drop them here</span>
            <input
              ref={fileRef}
              type="file"
              multiple
              accept={MEDIA_FILE_ACCEPT}
              className="hidden"
              onChange={(e) => {
                addFiles(e.target.files);
                e.target.value = '';
              }}
            />
          </div>
        )}
        <button type="button" onClick={() => onChange([...rows, newDraftRow({ blank: true })])} className={GHOST_BUTTON}>
          <EyeOff size={14} />
          Add blank
        </button>
        <p className="m-0 text-xs text-[#888]">
          {fileCount} {fileCount === 1 ? 'file' : 'files'}
          {breakCount > 0 && ` · ${breakCount} ${breakCount === 1 ? 'break' : 'breaks'}`} · {formatCueTime(totalMs)} in all
        </p>
        <p className="m-0 w-full text-xs text-[#666]">
          Files play top to bottom in this browser, from the music folder. Drag{' '}
          <GripVertical size={11} className="inline align-[-1px]" /> to change the order. Titles come from the
          file&apos;s tags, or from an <code>Artist - Title</code> file name. A blank (MC talk, intermission) hides
          Now Playing; with no file, the music stops there for its length, or until you press Play.
        </p>
      </div>
    </div>
  );
}
