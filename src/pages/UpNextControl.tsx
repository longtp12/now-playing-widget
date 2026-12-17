import React, { useState, useRef, useEffect } from 'react';
import { useAmpero } from '../hooks/useAmpero';
import { useAmperoSongSwitching } from '../hooks/useAmperoSwitching';
import { AmperoStatusBar } from '../components/AmperoPanel';
import { exportSetlist, importSetlist, mergeSongLists, getVisibleSongs } from '../lib/setlistIO';
import {
  DndContext,
  PointerSensor,
  TouchSensor,
  KeyboardSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  verticalListSortingStrategy,
  useSortable,
  arrayMove,
  sortableKeyboardCoordinates,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { useSetlistSongs } from '../hooks/useSetlistSongs';
import { useSetlists } from '../hooks/useSetlists';
import { usePwaPageMeta } from '../hooks/usePwaPageMeta';
import { useTrackSearch, type SearchStore } from '../hooks/useTrackSearch';
import { useSongHistory } from '../hooks/useSongHistory';
import { STOREFRONTS } from '../shared/storefronts';
import { useYoutubePlaylistLink } from '../hooks/useYoutubePlaylistLink';
import { parseVideoId, isValidVideoId, buildPlaylistUrl } from '../lib/youtubeUtils';
import { upgradeArtUrl } from '../lib/setlistIO';
import { SimilarTracksModal } from '../components/SimilarTracksModal';
import { RediscoverPanel } from '../components/RediscoverPanel';
import { GenerateSetlistPanel } from '../components/GenerateSetlistPanel';
import { SetlistSwitcher } from '../components/SetlistSwitcher';
import { Tooltip } from '../components/Tooltip';
import { isLocalHostname } from '../lib/isLocalHostname';
import { RowOverflowMenu, RowMenuItem } from '../components/RowOverflowMenu';
import {
  Check, Search, Eye, Lock, Pencil, ChevronUp, ChevronDown, ChevronsUp, X, RefreshCw,
  Download, Upload, ListVideo, Play, History, Sparkles, ArrowUpToLine,
} from 'lucide-react';
import type { ItunesTrack, SetlistSong } from '../types/upnext';

const DOT_COLORS = {
  subscribed: 'bg-[#22c55e] shadow-[0_0_6px_#22c55e]',
  connecting: 'bg-[#eab308] shadow-[0_0_6px_#eab308]',
  error: 'bg-[#ef4444] shadow-[0_0_6px_#ef4444]',
} as const;

const DOT_LABELS = { subscribed: 'Connected', connecting: 'Connecting…', error: 'Error' } as const;

function ConnectionDot({ status }: { readonly status: 'connecting' | 'subscribed' | 'error' }) {
  return (
    <span className="inline-flex items-center gap-[5px] text-xs text-[#aaa]">
      <span className={`inline-block size-2 rounded-full ${DOT_COLORS[status]}`} />
      {DOT_LABELS[status]}
    </span>
  );
}

const ARROW_TITLES: Record<'up' | 'down' | 'first', string> = {
  up: 'Move up',
  down: 'Move down',
  first: 'Move to top',
};

function ArrowButton({
  direction,
  disabled,
  onClick,
}: {
  direction: 'up' | 'down' | 'first';
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <Tooltip label={ARROW_TITLES[direction]}>
    <button
      onClick={onClick}
      disabled={disabled}
      aria-label={ARROW_TITLES[direction]}
      className={`flex size-10 shrink-0 items-center justify-center rounded-[5px] border border-white/[0.12] bg-transparent text-xs sm:size-[26px] ${
        disabled ? 'cursor-default text-[#444]' : 'cursor-pointer text-[#aaa]'
      }`}
    >
      {direction === 'up' && <ChevronUp size={15} />}
      {direction === 'down' && <ChevronDown size={15} />}
      {direction === 'first' && <ChevronsUp size={15} />}
    </button>
    </Tooltip>
  );
}

// Full class strings per accent so Tailwind can generate them (no dynamic `bg-${color}` names).
const ICON_ACCENTS = {
  gold: 'border-[#eab308]/40 bg-[#eab308]/15 text-[#eab308]',
  green: 'border-[#22c55e]/40 bg-[#22c55e]/15 text-[#22c55e]',
} as const;

/** Small icon button used for secret toggle and edit actions in each row. */
function IconButton({
  onClick,
  title,
  active,
  accent = 'gold',
  children,
}: {
  onClick: () => void;
  title: string;
  active?: boolean;
  /** Tint used when `active` is true. Defaults to the "secret" gold. */
  accent?: keyof typeof ICON_ACCENTS;
  children: React.ReactNode;
}) {
  return (
    <Tooltip label={title}>
    <button
      onClick={onClick}
      aria-label={title}
      className={`flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-[5px] border text-[13px] leading-none sm:size-[26px] ${
        active ? ICON_ACCENTS[accent] : 'border-white/[0.12] bg-transparent text-[#888]'
      }`}
    >
      {children}
    </button>
    </Tooltip>
  );
}

// Full class strings per accent so Tailwind can generate them (no dynamic `bg-${color}` names).
const TOOLBAR_ACCENTS = {
  gold: 'border-yellow-500/40 bg-yellow-500/15 text-yellow-500',
  red: 'border-red-400/40 bg-red-400/15 text-red-400',
  blue: 'border-blue-400/40 bg-blue-400/15 text-blue-400',
  violet: 'border-violet-400/40 bg-violet-400/15 text-violet-400',
} as const;

/**
 * Text + icon button for the toolbar. Shares the row buttons' look (lucide icon, 1px border,
 * radius 5, tinted accent when active) but keeps a label since toolbar actions are less self-evident.
 */
function ToolbarButton({
  icon,
  label,
  title,
  onClick,
  disabled,
  active,
  accent = 'gold',
}: {
  icon: React.ReactNode;
  label: string;
  title?: string;
  onClick: () => void;
  disabled?: boolean;
  active?: boolean;
  /** Tint used when `active` is true. */
  accent?: keyof typeof TOOLBAR_ACCENTS;
}) {
  let tone = 'border-white/[0.12] bg-transparent text-[#aaa] cursor-pointer';
  if (disabled) tone = 'border-white/[0.12] bg-transparent text-[#444] cursor-default';
  else if (active) tone = `${TOOLBAR_ACCENTS[accent]} cursor-pointer`;
  return (
    <Tooltip label={title ?? label}>
      <button
        onClick={onClick}
        disabled={disabled}
        aria-label={title ?? label}
        className={`flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-[5px] border px-3 text-xs whitespace-nowrap sm:h-[26px] ${tone}`}
      >
        {icon}
        <span>{label}</span>
      </button>
    </Tooltip>
  );
}

/**
 * Toolbar button with a hover/focus dropdown of alternative actions. Clicking the button itself
 * runs `onClick` (the default action); the menu is only for the alternatives. The wrapper's
 * top padding bridges the gap so the pointer can travel from button to menu without closing it.
 */
function ToolbarMenuButton({
  icon,
  label,
  title,
  onClick,
  disabled,
  options,
}: {
  icon: React.ReactNode;
  label: string;
  title: string;
  onClick: () => void;
  disabled?: boolean;
  options: { label: string; title: string; onSelect: () => void; disabled?: boolean }[];
}) {
  const tone = disabled
    ? 'border-white/[0.12] bg-transparent text-[#444] cursor-default'
    : 'border-white/[0.12] bg-transparent text-[#aaa] cursor-pointer';
  return (
    <div className="group relative">
      <Tooltip label={title}>
        <button
          onClick={onClick}
          disabled={disabled}
          aria-label={title}
          aria-haspopup="menu"
          className={`flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-[5px] border px-3 text-xs whitespace-nowrap sm:h-[26px] ${tone}`}
        >
          {icon}
          <span>{label}</span>
          <ChevronDown size={12} />
        </button>
      </Tooltip>
      <div
        role="menu"
        className="invisible absolute top-full left-0 z-50 min-w-full pt-1 opacity-0 transition-opacity group-focus-within:visible group-focus-within:opacity-100 group-hover:visible group-hover:opacity-100"
      >
        <div className="flex flex-col gap-0.5 rounded-lg border border-white/10 bg-[#18181b] p-1 shadow-xl">
          {options.map((o) => (
            <button
              key={o.label}
              role="menuitem"
              title={o.title}
              onClick={o.onSelect}
              disabled={o.disabled}
              className={`rounded-md px-2.5 py-1.5 text-left text-xs whitespace-nowrap ${
                o.disabled ? 'cursor-default text-[#444]' : 'cursor-pointer text-[#ccc] hover:bg-white/5'
              }`}
            >
              {o.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

const IMPORT_BTN = 'cursor-pointer rounded-md border-none px-3.5 py-1.5 text-xs font-semibold text-white';

const EDIT_INPUT =
  'box-border w-full rounded-[5px] border border-[#444] bg-[#252525] px-1.5 py-1 text-xs text-white outline-none';

function SortableSongRow({
  song,
  idx,
  isFirst,
  isLast,
  isCurrent,
  isEditing,
  isDone,
  doneError,
  onMoveFirst,
  onMoveUp,
  onMoveDown,
  onRemove,
  onToggleSecret,
  onStartEdit,
  onSaveEdit,
  onCancelEdit,
  onUpdateVideoId,
  onSkipVideo,
  onDone,
  onSuggestSimilar,
}: {
  readonly song: SetlistSong;
  readonly idx: number;
  readonly isFirst: boolean;
  readonly isLast: boolean;
  /** True for the track the Now Playing overlay is showing (first non-secret song). */
  readonly isCurrent: boolean;
  readonly isEditing: boolean;
  /** True while this row's Done confirmation is flashing, just before it's removed. */
  readonly isDone: boolean;
  readonly doneError: string | null | undefined;
  readonly onMoveFirst: () => void;
  readonly onMoveUp: () => void;
  readonly onMoveDown: () => void;
  readonly onRemove: () => void;
  readonly onToggleSecret: () => void;
  readonly onStartEdit: () => void;
  readonly onSaveEdit: (updates: Partial<SetlistSong>) => void;
  readonly onCancelEdit: () => void;
  readonly onUpdateVideoId: (videoId: string | null) => void;
  readonly onSkipVideo: () => void;
  readonly onDone: () => void;
  readonly onSuggestSimilar: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: song.id });

  // Local edit field state — reset whenever edit mode opens
  const [editTitle, setEditTitle] = useState(song.title);
  const [editArtist, setEditArtist] = useState(song.artist);
  const [editAlbum, setEditAlbum] = useState(song.album ?? '');
  const [editArtUrl, setEditArtUrl] = useState(song.artUrl ?? '');
  const [saveError, setSaveError] = useState<string | null>(null);

  // Local state for YouTube video ID input — syncs from song when not actively editing
  const [editVideoId, setEditVideoId] = useState<string>(song.youtubeVideoId ?? '');
  useEffect(() => {
    // Sync from the persisted value whenever it changes externally (auto-resolve, retry, etc.)
    setEditVideoId(song.youtubeVideoId ?? '');
  }, [song.youtubeVideoId]);

  useEffect(() => {
    if (isEditing) {
      setEditTitle(song.title);
      setEditArtist(song.artist);
      setEditAlbum(song.album ?? '');
      setEditArtUrl(song.artUrl ?? '');
      setSaveError(null);
    }
  }, [isEditing, song.title, song.artist, song.album, song.artUrl]);

  const isSecret = song.isSecret ?? false;

  let rowBorder = 'border-[#2a2a2a]';
  if (isDragging) rowBorder = 'border-[#555]';
  else if (isSecret) rowBorder = 'border-[#1f1f1f]';

  const rowClass = [
    'relative flex gap-1.5 rounded-[10px] border px-2 py-2.5 sm:gap-2.5 sm:px-3 sm:py-2.5',
    isEditing ? 'items-start' : 'items-center',
    isSecret ? 'bg-[#141414] opacity-60' : 'bg-[#1a1a1a]',
    rowBorder,
    isDragging ? 'z-10 scale-[1.02] shadow-[0_8px_24px_rgba(0,0,0,0.6)]' : '',
  ].join(' ');

  // Pre-compute border color for the YouTube video ID input to avoid nested ternaries in JSX
  const videoBorderClass =
    song.youtubeVideoId !== undefined && isValidVideoId(editVideoId) ? 'border-[#333]' : 'border-[#7f1d1d]';

  function handleVideoIdBlur() {
    const parsed = parseVideoId(editVideoId);
    if (parsed !== null) {
      onUpdateVideoId(parsed);
      setEditVideoId(parsed);
    } else {
      // Invalid / empty input — reset to the current persisted value to avoid confusion
      setEditVideoId(song.youtubeVideoId ?? '');
    }
  }

  function handleSave() {
    const trimTitle = editTitle.trim();
    const trimArtist = editArtist.trim();
    if (!trimTitle || !trimArtist) {
      setSaveError('Title and artist are required.');
      return;
    }
    onSaveEdit({
      title: trimTitle,
      artist: trimArtist,
      album: editAlbum.trim(),
      artUrl: editArtUrl.trim() || null,
    });
  }

  return (
    <li
      ref={setNodeRef}
      className={rowClass}
      style={{ transform: CSS.Transform.toString(transform), transition }}
    >
      {/* Drag handle */}
      <span
        {...attributes}
        {...listeners}
        className="flex shrink-0 cursor-grab touch-none items-center self-center rounded-[4px] px-0.5 py-0.5 text-base leading-none text-[#444] hover:text-[#888] sm:px-1"
        aria-label="Drag to reorder"
      >
        ⠿
      </span>

      {/* Position label */}
      <span
        className="min-w-[13px] shrink-0 self-center text-[10px] font-semibold tracking-[0.05em] text-[#555] uppercase sm:min-w-[22px]"
      >
        {idx + 1}
      </span>

      {/* Artwork — live preview during editing */}
      {isEditing ? (
        (editArtUrl.trim() ? (
          <img
            src={editArtUrl.trim()}
            alt=""
            className="size-9 shrink-0 self-center rounded-md object-cover sm:size-10"
            onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = 'none'; }}
          />
        ) : (
          <div className="size-9 shrink-0 self-center rounded-md bg-[#2a2a2a] sm:size-10" />
        ))
      ) : (
        song.artUrl ? (
          <img
            src={song.artUrl}
            alt=""
            className="size-9 shrink-0 rounded-md object-cover sm:size-10"
          />
        ) : (
          <div className="size-9 shrink-0 rounded-md bg-[#2a2a2a] sm:size-10" />
        )
      )}

      {/* Title / Artist — static display or inline edit fields */}
      {isEditing ? (
        <div className="flex min-w-0 flex-1 flex-col gap-[5px]">
          <input
            value={editTitle}
            onChange={(e) => setEditTitle(e.target.value)}
            placeholder="Title"
            className={EDIT_INPUT}
            aria-label="Song title"
          />
          <input
            value={editArtist}
            onChange={(e) => setEditArtist(e.target.value)}
            placeholder="Artist"
            className={EDIT_INPUT}
            aria-label="Artist"
          />
          <input
            value={editAlbum}
            onChange={(e) => setEditAlbum(e.target.value)}
            placeholder="Album (optional)"
            className={EDIT_INPUT}
            aria-label="Album"
          />
          <input
            value={editArtUrl}
            onChange={(e) => setEditArtUrl(e.target.value)}
            placeholder="Art URL (optional)"
            className={EDIT_INPUT}
            aria-label="Art URL"
          />
          {saveError && (
            <span className="text-[11px] text-[#ef4444]">{saveError}</span>
          )}
          <div className="mt-0.5 flex gap-1.5">
            <button
              onClick={handleSave}
              className="cursor-pointer rounded-[5px] border-none bg-[#2563eb] px-3 py-1 text-xs font-semibold text-white"
            >
              Save
            </button>
            <button
              onClick={onCancelEdit}
              className="cursor-pointer rounded-[5px] border border-[#444] bg-transparent px-3 py-1 text-xs text-[#888]"
            >
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-[5px]">
            <div className="truncate text-[13px] font-semibold text-white">
              {song.title}
            </div>
            {isCurrent && (
              <span className="shrink-0 rounded-[4px] border border-green-400/40 bg-green-400/15 px-1.5 py-px text-[10px] font-semibold tracking-[0.05em] text-green-400">
                Now playing
              </span>
            )}
            {isSecret && (
              <span className="hidden shrink-0 text-[10px] font-semibold text-[#eab308] sm:inline">🔒 Secret</span>
            )}
          </div>
          <div className="truncate text-xs text-[#888]">
            {song.artist}
          </div>

          {/* YouTube video ID controls — desktop only; not useful for on-the-fly mobile control and just adds clutter there */}
          <div className="hidden sm:block">
            {song.youtubeVideoId === null ? (
              // Explicitly skipped — show dimmed label + un-skip option
              <div className="mt-1 flex items-center gap-[5px]">
                <span className="text-[10px] text-[#555] italic">▶ skipped</span>
                <button
                  onClick={onSkipVideo}
                  title="Un-skip (reset to needs attention)"
                  className="cursor-pointer rounded-[4px] border border-[#333] bg-transparent px-1.5 py-px text-[10px] text-[#555]"
                >
                  ↩ un-skip
                </button>
              </div>
            ) : (
              // undefined or string — show the editable input + skip + retry
              <div className="mt-1 flex items-center gap-1">
                <input
                  value={editVideoId}
                  onChange={(e) => setEditVideoId(e.target.value)}
                  onBlur={handleVideoIdBlur}
                  placeholder="YouTube ID or URL"
                  title="Paste a YouTube video ID or URL (e.g. dQw4w9WgXcQ)"
                  className={`box-border w-[110px] rounded-[4px] border px-[5px] py-0.5 font-mono text-[10px] outline-none ${videoBorderClass} ${
                    song.youtubeVideoId === undefined
                      ? 'bg-[rgba(239,68,68,0.08)] text-[#fca5a5]'
                      : 'bg-[#252525] text-[#aaa]'
                  }`}
                />
                <button
                  onClick={onSkipVideo}
                  title="Skip — exclude this song from the playlist"
                  className="shrink-0 cursor-pointer rounded-[4px] border border-[#333] bg-transparent px-1.5 py-px text-[10px] text-[#555]"
                >
                  Skip
                </button>
                {typeof song.youtubeVideoId === 'string' && isValidVideoId(song.youtubeVideoId) && (
                  <a
                    href={`https://www.youtube.com/watch?v=${song.youtubeVideoId}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    title="Play the YouTube tutorial in a new tab"
                    className="inline-flex shrink-0 items-center gap-[3px] rounded-[4px] border border-red-400/40 px-1.5 py-px text-[10px] text-red-400 no-underline hover:bg-red-400/10"
                  >
                    <Play size={10} />
                    Play
                  </a>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Controls — on narrow screens only Edit/Remove/Done stay inline; the rest
          move into a tap-to-open overflow menu so rows keep room for the title. */}
      {!isEditing && (
        <div className="flex shrink-0 items-center gap-1 sm:gap-1">
          {/* Suggest similar — Last.fm similar-tracks lookup (desktop only) */}
          <span className="hidden sm:inline-flex">
            <IconButton onClick={onSuggestSimilar} title="Suggest similar tracks">
              <Search size={14} />
            </IconButton>
          </span>
          {/* Secret toggle (desktop only) */}
          <span className="hidden sm:inline-flex">
            <IconButton onClick={onToggleSecret} title={isSecret ? 'Unhide from overlay' : 'Hide from overlay (secret)'} active={isSecret}>
              {isSecret ? <Lock size={14} /> : <Eye size={14} />}
            </IconButton>
          </span>
          {/* Edit (desktop only) */}
          <span className="hidden sm:inline-flex">
            <IconButton onClick={onStartEdit} title="Edit song info">
              <Pencil size={14} />
            </IconButton>
          </span>
          {/* Move buttons (desktop only) — on mobile, drag-and-drop already reorders */}
          <span className="hidden sm:inline-flex">
            <ArrowButton direction="first" disabled={isFirst} onClick={onMoveFirst} />
          </span>
          <span className="hidden sm:inline-flex">
            <ArrowButton direction="up" disabled={isFirst} onClick={onMoveUp} />
          </span>
          <span className="hidden sm:inline-flex">
            <ArrowButton direction="down" disabled={isLast} onClick={onMoveDown} />
          </span>
          <Tooltip label="Remove from set list">
            <button
              onClick={onRemove}
              className="flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-[5px] border border-white/[0.12] bg-transparent text-[#888] hover:text-[#ef4444] sm:size-[26px]"
              aria-label="Remove from set list"
            >
              <X size={15} />
            </button>
          </Tooltip>
          {/* Done — logs to history, then removes from the active set list */}
          <IconButton onClick={onDone} title="Done — mark as played and log to history" active={isDone} accent="green">
            <Check size={15} />
          </IconButton>
          {/* Overflow menu — mobile only — holds the actions hidden above */}
          <span className="inline-flex sm:hidden">
            <RowOverflowMenu>
              <RowMenuItem icon={<Pencil size={15} />} label="Edit song info" onClick={onStartEdit} />
              <RowMenuItem icon={<Search size={15} />} label="Suggest similar tracks" onClick={onSuggestSimilar} />
              <RowMenuItem
                icon={isSecret ? <Lock size={15} /> : <Eye size={15} />}
                label={isSecret ? 'Unhide from overlay' : 'Hide from overlay (secret)'}
                onClick={onToggleSecret}
                active={isSecret}
              />
              <RowMenuItem icon={<ChevronsUp size={15} />} label="Move to top" onClick={onMoveFirst} disabled={isFirst} />
              <RowMenuItem icon={<ChevronUp size={15} />} label="Move up" onClick={onMoveUp} disabled={isFirst} />
              <RowMenuItem icon={<ChevronDown size={15} />} label="Move down" onClick={onMoveDown} disabled={isLast} />
            </RowOverflowMenu>
          </span>
        </div>
      )}
      {doneError && (
        <div className="absolute right-3 -bottom-[18px] left-3 text-[11px] text-[#f87171]">
          {doneError}
        </div>
      )}
    </li>
  );
}

export function UpNextControl() {
  // Distinguishes a home-screen install made from the local dev server (or a LAN
  // address used to test on a phone) from one made from the real deployed site,
  // so the two icons don't get confused on the home screen.
  const isDev = isLocalHostname(window.location.hostname);
  usePwaPageMeta({
    manifestHref: isDev ? '/manifest-up-next-control-dev.json' : '/manifest-up-next-control.json',
    appleTouchIconHref: isDev ? '/icons/up-next-control-dev-180.png' : '/icons/up-next-control-180.png',
    appTitle: isDev ? 'Up Next Dev' : 'Up Next',
    themeColor: '#111111',
    serviceWorkerHref: '/sw-up-next-control.js',
    scope: '/up-next/control',
  });

  const [query, setQuery] = useState('');
  const [searchStore, setSearchStore] = useState<SearchStore>('gb');
  const { songs, listId, connectionStatus, addSong, removeSong, moveSongUp, moveSongDown, moveSongFirst, reorderSongs, replaceSongs, toggleSecret, setAllSecret, updateSong, batchUpdateVideoIds, refresh } = useSetlistSongs();
  const { lists, activeId, switchList, createList, duplicateList, renameList, deleteList, refresh: refreshLists } = useSetlists();
  // Same song the Now Playing overlay shows: the first one that is not secret.
  const currentSongId = getVisibleSongs(songs)[0]?.id ?? null;

  // The Ampero switches to the current song's tone when the song changes (Done, reorder…).
  const ampero = useAmpero({ switching: true });
  useAmperoSongSwitching({
    ampero,
    songId: currentSongId,
    tone: songs.find((s) => s.id === currentSongId)?.ampero,
  });

  // Manual refresh — iOS can leave the PWA's realtime websocket dead after backgrounding,
  // otherwise requiring a full app restart to see changes made from another device.
  const [refreshing, setRefreshing] = useState(false);
  async function handleRefresh() {
    setRefreshing(true);
    try {
      await Promise.all([refresh(), refreshLists()]);
    } finally {
      setRefreshing(false);
    }
  }

  // Track which row (by song id) is currently open for inline editing.
  // Only one row can be in edit mode at a time.
  const [editingId, setEditingId] = useState<string | null>(null);

  // Set List History — "Done" button state
  const { logSongPlayed } = useSongHistory(listId);
  const [doneIds, setDoneIds] = useState<Set<string>>(new Set());
  const [doneErrors, setDoneErrors] = useState<Record<string, string>>({});
  const [rediscoverOpen, setRediscoverOpen] = useState(false);
  const [generateOpen, setGenerateOpen] = useState(false);

  /**
   * The entire history-logging mechanism: clicking Done on a song logs it,
   * then removes it from the active set list. Each click is independent —
   * there is no separate "save the whole session" step. The two writes hit
   * separate tables, so a failure in either one is surfaced inline rather
   * than silently leaving the row in a removed-but-not-logged (or vice versa)
   * state; on log failure the row is left untouched and can be retried.
   */
  async function handleDone(song: SetlistSong) {
    setDoneErrors((prev) => {
      if (!(song.id in prev)) return prev;
      const next = { ...prev };
      delete next[song.id];
      return next;
    });
    setDoneIds((prev) => new Set(prev).add(song.id));
    try {
      await logSongPlayed(song);
    } catch {
      setDoneIds((prev) => {
        const next = new Set(prev);
        next.delete(song.id);
        return next;
      });
      setDoneErrors((prev) => ({ ...prev, [song.id]: 'Could not log to history — song was not removed.' }));
      return;
    }
    // Brief flash so the filled tick is visible before the row animates out.
    await new Promise((resolve) => setTimeout(resolve, 450));
    try {
      await removeSong(song.id);
    } catch {
      setDoneErrors((prev) => ({
        ...prev,
        [song.id]: 'Logged to history, but removal from the set list failed — remove it manually.',
      }));
    } finally {
      setDoneIds((prev) => {
        const next = new Set(prev);
        next.delete(song.id);
        return next;
      });
    }
  }

  // "Suggest similar" modal — which song's similar tracks are being browsed, if any
  const [similarModalSong, setSimilarModalSong] = useState<SetlistSong | null>(null);

  // Import state
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [pendingImport, setPendingImport] = useState<{ songs: import('../types/upnext').SetlistSong[]; count: number } | null>(null);

  // YouTube "Practice on YouTube" feature
  const { resolving, resolveProgress, generateLink } = useYoutubePlaylistLink(batchUpdateVideoIds);
  const [generatedUrl, setGeneratedUrl] = useState<string | null>(null);

  // Recompute the URL whenever any song's youtubeVideoId changes while a link is displayed.
  // We key only on video IDs (not titles/artists) to avoid rebuilding on unrelated edits.
  const videoIdKey = songs.map((s) => `${s.id}:${String(s.youtubeVideoId)}`).join(',');
  useEffect(() => {
    if (generatedUrl === null) return;
    setGeneratedUrl(buildPlaylistUrl(songs));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [videoIdKey]); // intentionally omit `generatedUrl` and `songs` — only fire on ID changes
  const [youtubeFailed, setYoutubeFailed] = useState<SetlistSong[]>([]);
  const [youtubeError, setYoutubeError] = useState<string | null>(null);

  // Swapping lists: drop everything that described the previous list.
  useEffect(() => {
    setEditingId(null);
    setGeneratedUrl(null);
    setYoutubeFailed([]);
    setYoutubeError(null);
    setPendingImport(null);
    setImportError(null);
  }, [listId]);

  async function handleGenerateLink() {
    if (songs.length === 0) {
      setYoutubeError('No songs in the set list.');
      setYoutubeFailed([]);
      return;
    }
    setYoutubeError(null);
    setYoutubeFailed([]);
    setGeneratedUrl(null);
    try {
      const { url, failed, tooMany } = await generateLink(songs);
      setYoutubeFailed(failed);
      if (tooMany) {
        setYoutubeError('Playlist limited to 50 songs — only the first 50 are included.');
      }
      if (url) {
        setGeneratedUrl(url);
      } else {
        setYoutubeError('All non-secret songs are either skipped or have no video ID yet.');
      }
    } catch {
      setYoutubeError('Something went wrong. Please try again.');
    }
  }

  function handleOpenYoutube() {
    if (generatedUrl) {
      window.open(generatedUrl, '_blank', 'noopener,noreferrer');
    }
  }

  async function handleImportFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    // Reset so the same file can be re-selected after an error
    e.target.value = '';
    if (!file) return;
    setImportError(null);
    try {
      const imported = await importSetlist(file);
      setPendingImport({ songs: imported, count: imported.length });
    } catch (err) {
      setImportError(err instanceof Error ? err.message : "This doesn't look like a valid set list file");
    }
  }

  async function handleImportConfirm(mode: 'overwrite' | 'add') {
    if (!pendingImport) return;
    const next = mode === 'overwrite'
      ? pendingImport.songs
      : mergeSongLists(songs, pendingImport.songs);
    setPendingImport(null);
    await replaceSongs(next);
  }

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  function handleDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIndex = songs.findIndex((s) => s.id === active.id);
    const newIndex = songs.findIndex((s) => s.id === over.id);
    const newOrder = arrayMove(songs, oldIndex, newIndex).map((s) => s.id);
    reorderSongs(newOrder);
  }
  const { results, isLoading, error } = useTrackSearch(query, searchStore);
  const allSecret = songs.length > 0 && songs.every((s) => s.isSecret ?? false);
  // True when a non-secret song sits below a secret one, i.e. there is something to move up.
  const canReorganize = songs.some(
    (s, i) => !(s.isSecret ?? false) && songs.slice(0, i).some((p) => p.isSecret ?? false),
  );

  // Stable partition: enabled songs first, secret songs after, relative order kept in both
  // groups. getVisibleSongs() filters secrets, so the overlays' order doesn't change.
  function handleReorganize() {
    void replaceSongs([
      ...songs.filter((s) => !(s.isSecret ?? false)),
      ...songs.filter((s) => s.isSecret ?? false),
    ]);
  }

  const byArtist = (a: SetlistSong, b: SetlistSong) =>
    a.artist.localeCompare(b.artist, undefined, { sensitivity: 'base' });
  const canSortByArtist = songs.some((s, i) => i > 0 && byArtist(songs[i - 1], s) > 0);

  // Array.prototype.sort is stable, so songs by the same artist keep their current order.
  function handleSortByArtist() {
    void replaceSongs([...songs].sort(byArtist));
  }

  function practiceButtonLabel(): string {
    if (!resolving && generatedUrl) return 'Practice on YouTube';
    if (!resolving) return 'Generate YouTube Link';
    if (resolveProgress) return `Matching ${resolveProgress.done} of ${resolveProgress.total} songs…`;
    return 'Matching…';
  }

  const handleSelect = (track: ItunesTrack) => {
    addSong({
      title: track.trackName,
      artist: track.artistName,
      album: track.collectionName ?? '',
      artUrl: upgradeArtUrl(track.artworkUrl100),
      isSecret: false,
    });
    setQuery('');
  };

  return (
    <div className="box-border min-h-screen bg-[#111] p-4 text-white sm:p-6 md:p-8">
      {/* overscroll-behavior (iOS Safari 16+) suppresses the rubber-band bounce itself;
          the dark background is a fallback so any residual/older-iOS bounce shows dark
          instead of the browser's default white. */}
      <style>{`html, body { width: 100%; height: 100%; background: #111; overscroll-behavior: none; }`}</style>
      {/* Header */}
      <div className="mb-1.5 flex items-center justify-between">
        <h1 className="m-0 text-xl font-bold">Set List Control Panel</h1>
        <div className="flex items-center gap-2.5">
          <ConnectionDot status={connectionStatus} />
          <Tooltip label="Refresh set list">
            <button
              onClick={handleRefresh}
              disabled={refreshing}
              aria-label="Refresh set list"
              className={`flex size-9 shrink-0 items-center justify-center rounded-[5px] border border-white/[0.12] bg-transparent text-[#aaa] sm:size-[26px] ${
                refreshing ? 'cursor-default' : 'cursor-pointer'
              }`}
            >
              <RefreshCw size={14} className={refreshing ? 'animate-spin' : ''} />
            </button>
          </Tooltip>
        </div>
      </div>

      {ampero.link !== 'unsupported' && (
        <div className="mb-3">
          <AmperoStatusBar ampero={ampero} />
        </div>
      )}

      <SetlistSwitcher
        lists={lists}
        activeId={activeId}
        onSwitch={switchList}
        onCreate={createList}
        onDuplicate={duplicateList}
        onRename={renameList}
        onDelete={deleteList}
      />

      {/* Helper note */}
      <p className="mb-[22px] text-xs leading-normal text-[#666]">
        The live list always feeds the <strong className="text-[#888]">Up Next</strong> overlay.
        It also feeds the <strong className="text-[#888]">Now Playing</strong> overlay when that
        URL includes <code className="text-[#aaa]">?mode=setlist</code>.
      </p>

      {/* Search input */}
      <div className="relative mb-1.5">
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search for a track to add…"
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          // text-base = 16px: ≥16px prevents iOS Safari from auto-zooming the viewport
          className="box-border w-full rounded-lg border border-[#333] bg-[#1e1e1e] px-3 py-2.5 text-base text-white outline-none"
        />
        {isLoading && (
          <span className="absolute top-1/2 right-3 -translate-y-1/2 text-xs text-[#666]">
            Searching…
          </span>
        )}
      </div>

      {/* Storefront select */}
      <div className="mb-2 flex items-center justify-end gap-1.5">
        <label htmlFor="search-store" className="text-[11px] text-[#666]">
          Storefront
        </label>
        <select
          id="search-store"
          value={searchStore}
          onChange={(e) => setSearchStore(e.target.value as SearchStore)}
          title="Search results come from the UK store by default. If a Japanese track isn't found by its English title, switch to the JP store and search its native title instead."
          className="cursor-pointer rounded-md border border-[#333] bg-[#1e1e1e] px-2 py-1 text-[11px] text-[#ccc]"
        >
          {STOREFRONTS.map((s) => (
            <option key={s.code} value={s.code}>
              {s.label}
            </option>
          ))}
        </select>
      </div>

      {/* Inline search error */}
      {error && (
        <div className="mb-2 text-xs text-[#ef4444]">{error}</div>
      )}

      {/* Search results dropdown */}
      {results.length > 0 && (
        <ul className="mb-5 overflow-hidden rounded-[10px] border border-[#2a2a2a] bg-[#1a1a1a]">
          {results.map((track) => (
            <li key={track.trackId}>
              <button
                onClick={() => handleSelect(track)}
                // touch-manipulation removes the 300ms tap delay on mobile
                className="flex w-full cursor-pointer touch-manipulation items-center gap-3 border-b border-[#222] bg-transparent px-3 py-2.5 text-left text-white hover:bg-[#252525]"
              >
                <img
                  src={track.artworkUrl100}
                  alt=""
                  className="size-10 shrink-0 rounded-[5px] object-cover"
                />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[13px] font-semibold">{track.trackName}</div>
                  <div className="truncate text-xs text-[#888]">{track.artistName}</div>
                </div>
                <span className="shrink-0 text-[11px] text-[#555]">+ Add</span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {/* Hidden file input for import */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".json"
        className="hidden"
        onChange={handleImportFileChange}
      />

      {/* Export / Import toolbar — wraps to multiple lines instead of forcing horizontal page scroll */}
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <ToolbarButton
          icon={<Download size={14} />}
          label="Export"
          title="Download the set list as a JSON file"
          onClick={() => exportSetlist(songs)}
        />
        <ToolbarButton
          icon={<Upload size={14} />}
          label="Import"
          title="Import a set list from a JSON file"
          onClick={() => { setImportError(null); fileInputRef.current?.click(); }}
        />
        <ToolbarButton
          icon={allSecret ? <Eye size={14} /> : <Lock size={14} />}
          label={allSecret ? 'Unhide All' : 'Secret All'}
          title={allSecret ? 'Unhide all songs from the overlay' : 'Hide all songs from the overlay (secret)'}
          onClick={() => setAllSecret(!allSecret)}
          disabled={songs.length === 0}
          active={allSecret}
          accent="gold"
        />
        <ToolbarMenuButton
          icon={<ArrowUpToLine size={14} />}
          label="Reorganize"
          title="Move all enabled (non-secret) songs to the top, keeping their order"
          onClick={handleReorganize}
          disabled={!canReorganize}
          options={[
            {
              label: 'Enabled songs first',
              title: 'Move all enabled (non-secret) songs to the top, keeping their order',
              onSelect: handleReorganize,
              disabled: !canReorganize,
            },
            {
              label: 'By artist name',
              title: 'Sort the whole set list A–Z by artist, keeping the order within each artist',
              onSelect: handleSortByArtist,
              disabled: !canSortByArtist,
            },
          ]}
        />
        <ToolbarButton
          icon={generatedUrl ? <Play size={14} /> : <ListVideo size={14} />}
          label={practiceButtonLabel()}
          title={generatedUrl
            ? 'Open this temporary anonymous playlist in YouTube'
            : 'Auto-match songs to YouTube videos, then build a playlist link'}
          onClick={generatedUrl ? handleOpenYoutube : handleGenerateLink}
          disabled={resolving || songs.length === 0}
          active
          accent="red"
        />
        <ToolbarButton
          icon={<History size={14} />}
          label="Rediscover"
          title="Songs you haven't played recently"
          onClick={() => setRediscoverOpen((v) => !v)}
          active={rediscoverOpen}
          accent="blue"
        />
        <ToolbarButton
          icon={<Sparkles size={14} />}
          label="Generate"
          title="Generate a set list from seed songs or artists"
          onClick={() => setGenerateOpen((v) => !v)}
          active={generateOpen}
          accent="violet"
        />
      </div>

      {/* Generate panel */}
      {generateOpen && (
        <div className="mb-3.5">
          <GenerateSetlistPanel key={listId ?? 'loading'} listId={listId} currentSongs={songs} onReplaceSongs={replaceSongs} />
        </div>
      )}

      {/* Rediscover panel */}
      {rediscoverOpen && (
        <div className="mb-3.5">
          <RediscoverPanel key={listId ?? 'loading'} listId={listId} currentSongs={songs} onAddSong={addSong} />
        </div>
      )}

      {/* Generated URL preview */}
      {generatedUrl && (
        <div className="mb-2.5 flex items-center gap-2">
          <a
            href={generatedUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="min-w-0 flex-1 truncate text-[11px] text-[#f87171]"
          >
            {generatedUrl}
          </a>
          <button
            onClick={() => setGeneratedUrl(null)}
            title="Clear link"
            className="shrink-0 cursor-pointer border-none bg-transparent px-0.5 text-sm leading-none text-[#555]"
          >
            ×
          </button>
        </div>
      )}

      {/* YouTube error / truncation notice */}
      {youtubeError && (
        <div className="mb-2 text-xs text-[#f87171]">{youtubeError}</div>
      )}

      {/* YouTube unresolved songs warning */}
      {youtubeFailed.length > 0 && (
        <div className="mb-3 rounded-lg border border-[rgba(239,68,68,0.25)] bg-[rgba(239,68,68,0.08)] px-3 py-2.5 text-xs">
          <div className="mb-1.5 flex items-center justify-between">
            <span className="font-semibold text-[#f87171]">
              These songs aren't in the playlist yet:
            </span>
            <button
              onClick={() => setYoutubeFailed([])}
              title="Dismiss"
              className="shrink-0 cursor-pointer border-none bg-transparent px-0.5 text-base leading-none text-[#7f3333]"
            >
              ×
            </button>
          </div>
          <ul className="pl-4 leading-[1.7] text-[#aaa]">
            {youtubeFailed.map((s) => (
              <li key={s.id}>
                {s.title} — {s.artist}
              </li>
            ))}
          </ul>
          <div className="mt-1.5 text-[#666]">
            Enter a YouTube ID or URL in each row, or click Skip to exclude them.
          </div>
        </div>
      )}

      {/* Import error */}
      {importError && (
        <div className="mb-2.5 text-xs text-[#ef4444]">{importError}</div>
      )}

      {/* Import confirmation prompt */}
      {pendingImport && (
        <div className="mb-3.5 rounded-[10px] border border-[#333] bg-[#1a1a1a] px-4 py-3.5 text-[13px]">
          <div className="mb-3 text-[#ccc]">
            Import <strong className="text-white">{pendingImport.count} song{pendingImport.count !== 1 ? 's' : ''}</strong> — what would you like to do?
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              onClick={() => handleImportConfirm('overwrite')}
              className={`${IMPORT_BTN} bg-[#ef4444]`}
            >
              Overwrite current list
            </button>
            <button
              onClick={() => handleImportConfirm('add')}
              className={`${IMPORT_BTN} bg-[#22c55e]`}
            >
              Add to existing list
            </button>
            <button
              onClick={() => setPendingImport(null)}
              className="cursor-pointer rounded-md border border-[#444] bg-transparent px-3.5 py-1.5 text-xs text-[#888]"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Set list */}
      {songs.length === 0 ? (
        <div className="rounded-[10px] border border-dashed border-[#2a2a2a] py-8 text-center text-[13px] text-[#444]">
          Your set list is empty — search above to add songs.
        </div>
      ) : (
        <DndContext sensors={sensors} onDragEnd={handleDragEnd}>
          <SortableContext items={songs.map((s) => s.id)} strategy={verticalListSortingStrategy}>
            <ul className="flex flex-col gap-2">
              {songs.map((song, idx) => (
                <SortableSongRow
                  key={song.id}
                  song={song}
                  idx={idx}
                  isFirst={idx === 0}
                  isLast={idx === songs.length - 1}
                  isCurrent={song.id === currentSongId}
                  isEditing={editingId === song.id}
                  isDone={doneIds.has(song.id)}
                  doneError={doneErrors[song.id]}
                  onMoveFirst={() => moveSongFirst(song.id)}
                  onMoveUp={() => moveSongUp(song.id)}
                  onMoveDown={() => moveSongDown(song.id)}
                  onRemove={() => removeSong(song.id)}
                  onToggleSecret={() => toggleSecret(song.id)}
                  onStartEdit={() => setEditingId(song.id)}
                  onSaveEdit={(updates) => {
                    updateSong(song.id, updates);
                    setEditingId(null);
                  }}
                  onCancelEdit={() => setEditingId(null)}
                  onUpdateVideoId={(videoId) => updateSong(song.id, { youtubeVideoId: videoId })}
                  onSkipVideo={() =>
                    // null = skipped; un-skip resets to undefined (needs attention) via omitting the key
                    song.youtubeVideoId === null
                      ? updateSong(song.id, { youtubeVideoId: undefined })
                      : updateSong(song.id, { youtubeVideoId: null })
                  }
                  onDone={() => handleDone(song)}
                  onSuggestSimilar={() => setSimilarModalSong(song)}
                />
              ))}
            </ul>
          </SortableContext>
        </DndContext>
      )}

      {similarModalSong && (
        <SimilarTracksModal
          song={similarModalSong}
          existingSongs={songs}
          onClose={() => setSimilarModalSong(null)}
          onAdd={addSong}
        />
      )}
    </div>
  );
}

