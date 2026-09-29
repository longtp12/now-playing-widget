import React, { useState, useRef, useEffect } from 'react';
import { exportSetlist, importSetlist, mergeSongLists } from '../lib/setlistIO';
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
import { Tooltip } from '../components/Tooltip';
import { RowOverflowMenu, RowMenuItem } from '../components/RowOverflowMenu';
import {
  Check, Search, Eye, Lock, Pencil, ChevronUp, ChevronDown, ChevronsUp, X, RefreshCw,
  Download, Upload, ListVideo, Play, History, Sparkles,
} from 'lucide-react';
import type { ItunesTrack, SetlistSong } from '../types/upnext';

/** True on localhost or a LAN dev-server address (e.g. testing over `vite --host` from a phone). */
function isLocalHostname(hostname: string): boolean {
  if (hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]') return true;
  if (hostname.endsWith('.local')) return true;
  return /^(10\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.)/.test(hostname);
}

function ConnectionDot({ status }: { readonly status: 'connecting' | 'subscribed' | 'error' }) {
  let color = '#ef4444';
  if (status === 'subscribed') color = '#22c55e';
  else if (status === 'connecting') color = '#eab308';

  let label = 'Error';
  if (status === 'subscribed') label = 'Connected';
  else if (status === 'connecting') label = 'Connecting…';
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12, color: '#aaa' }}>
      <span
        style={{
          display: 'inline-block',
          width: 8,
          height: 8,
          borderRadius: '50%',
          background: color,
          boxShadow: `0 0 6px ${color}`,
        }}
      />
      {label}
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
      className="flex size-10 shrink-0 items-center justify-center sm:size-[26px]"
      style={{
        background: 'transparent',
        border: '1px solid rgba(255,255,255,0.12)',
        borderRadius: 5,
        color: disabled ? '#444' : '#aaa',
        fontSize: 12,
        cursor: disabled ? 'default' : 'pointer',
      }}
    >
      {direction === 'up' && <ChevronUp size={15} />}
      {direction === 'down' && <ChevronDown size={15} />}
      {direction === 'first' && <ChevronsUp size={15} />}
    </button>
    </Tooltip>
  );
}

/** Small icon button used for secret toggle and edit actions in each row. */
function IconButton({
  onClick,
  title,
  active,
  activeColor = '#eab308',
  children,
}: {
  onClick: () => void;
  title: string;
  active?: boolean;
  /** Accent color used when `active` is true. Defaults to the "secret" gold. */
  activeColor?: string;
  children: React.ReactNode;
}) {
  return (
    <Tooltip label={title}>
    <button
      onClick={onClick}
      aria-label={title}
      className="flex size-10 shrink-0 items-center justify-center sm:size-[26px]"
      style={{
        background: active ? `${activeColor}26` : 'transparent',
        border: `1px solid ${active ? `${activeColor}66` : 'rgba(255,255,255,0.12)'}`,
        borderRadius: 5,
        color: active ? activeColor : '#888',
        fontSize: 13,
        cursor: 'pointer',
        lineHeight: 1,
      }}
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

const editInputStyle: React.CSSProperties = {
  background: '#252525',
  border: '1px solid #444',
  borderRadius: 5,
  color: '#fff',
  fontSize: 12,
  padding: '4px 6px',
  width: '100%',
  boxSizing: 'border-box',
  outline: 'none',
};

function SortableSongRow({
  song,
  idx,
  isFirst,
  isLast,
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

  const rowStyle: React.CSSProperties = {
    display: 'flex',
    alignItems: isEditing ? 'flex-start' : 'center',
    background: isSecret ? '#141414' : '#1a1a1a',
    borderRadius: 10,
    border: isDragging ? '1px solid #555' : isSecret ? '1px solid #1f1f1f' : '1px solid #2a2a2a',
    transform: CSS.Transform.toString(transform),
    transition,
    boxShadow: isDragging ? '0 8px 24px rgba(0,0,0,0.6)' : undefined,
    scale: isDragging ? '1.02' : undefined,
    zIndex: isDragging ? 10 : undefined,
    position: 'relative',
    opacity: isSecret ? 0.6 : 1,
  };

  // Pre-compute border color for the YouTube video ID input to avoid nested ternaries in JSX
  const videoBorderColor =
    song.youtubeVideoId !== undefined && isValidVideoId(editVideoId) ? '#333' : '#7f1d1d';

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
    <li ref={setNodeRef} className="gap-1.5 px-2 py-2.5 sm:gap-2.5 sm:px-3 sm:py-2.5" style={rowStyle}>
      {/* Drag handle */}
      <span
        {...attributes}
        {...listeners}
        className="px-0.5 sm:px-1"
        style={{
          cursor: 'grab',
          color: '#444',
          fontSize: 16,
          lineHeight: 1,
          flexShrink: 0,
          display: 'flex',
          alignItems: 'center',
          paddingTop: 2,
          paddingBottom: 2,
          borderRadius: 4,
          touchAction: 'none',
          alignSelf: 'center',
        }}
        aria-label="Drag to reorder"
        onMouseEnter={(e) => (e.currentTarget.style.color = '#888')}
        onMouseLeave={(e) => (e.currentTarget.style.color = '#444')}
      >
        ⠿
      </span>

      {/* Position label */}
      <span
        className="min-w-[13px] sm:min-w-[22px]"
        style={{
          fontSize: 10,
          color: '#555',
          fontWeight: 600,
          letterSpacing: '0.05em',
          textTransform: 'uppercase',
          flexShrink: 0,
          alignSelf: 'center',
        }}
      >
        {idx + 1}
      </span>

      {/* Artwork — live preview during editing */}
      {isEditing ? (
        (editArtUrl.trim() ? (
          <img
            src={editArtUrl.trim()}
            alt=""
            className="size-9 sm:size-10"
            style={{ borderRadius: 6, objectFit: 'cover', flexShrink: 0, alignSelf: 'center' }}
            onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = 'none'; }}
          />
        ) : (
          <div className="size-9 sm:size-10" style={{ borderRadius: 6, background: '#2a2a2a', flexShrink: 0, alignSelf: 'center' }} />
        ))
      ) : (
        song.artUrl ? (
          <img
            src={song.artUrl}
            alt=""
            className="size-9 sm:size-10"
            style={{ borderRadius: 6, objectFit: 'cover', flexShrink: 0 }}
          />
        ) : (
          <div className="size-9 sm:size-10" style={{ borderRadius: 6, background: '#2a2a2a', flexShrink: 0 }} />
        )
      )}

      {/* Title / Artist — static display or inline edit fields */}
      {isEditing ? (
        <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 5 }}>
          <input
            value={editTitle}
            onChange={(e) => setEditTitle(e.target.value)}
            placeholder="Title"
            style={editInputStyle}
            aria-label="Song title"
          />
          <input
            value={editArtist}
            onChange={(e) => setEditArtist(e.target.value)}
            placeholder="Artist"
            style={editInputStyle}
            aria-label="Artist"
          />
          <input
            value={editAlbum}
            onChange={(e) => setEditAlbum(e.target.value)}
            placeholder="Album (optional)"
            style={editInputStyle}
            aria-label="Album"
          />
          <input
            value={editArtUrl}
            onChange={(e) => setEditArtUrl(e.target.value)}
            placeholder="Art URL (optional)"
            style={editInputStyle}
            aria-label="Art URL"
          />
          {saveError && (
            <span style={{ fontSize: 11, color: '#ef4444' }}>{saveError}</span>
          )}
          <div style={{ display: 'flex', gap: 6, marginTop: 2 }}>
            <button
              onClick={handleSave}
              style={{
                background: '#2563eb',
                border: 'none',
                borderRadius: 5,
                color: '#fff',
                fontSize: 12,
                padding: '4px 12px',
                cursor: 'pointer',
                fontWeight: 600,
              }}
            >
              Save
            </button>
            <button
              onClick={onCancelEdit}
              style={{
                background: 'transparent',
                border: '1px solid #444',
                borderRadius: 5,
                color: '#888',
                fontSize: 12,
                padding: '4px 12px',
                cursor: 'pointer',
              }}
            >
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
            <div
              style={{
                fontSize: 13,
                fontWeight: 600,
                color: '#fff',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {song.title}
            </div>
            {isSecret && (
              <span className="hidden sm:inline" style={{ fontSize: 10, color: '#eab308', fontWeight: 600, flexShrink: 0 }}>🔒 Secret</span>
            )}
          </div>
          <div
            style={{
              fontSize: 12,
              color: '#888',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {song.artist}
          </div>

          {/* YouTube video ID controls — desktop only; not useful for on-the-fly mobile control and just adds clutter there */}
          <div className="hidden sm:block">
            {song.youtubeVideoId === null ? (
              // Explicitly skipped — show dimmed label + un-skip option
              <div style={{ display: 'flex', alignItems: 'center', gap: 5, marginTop: 4 }}>
                <span style={{ fontSize: 10, color: '#555', fontStyle: 'italic' }}>▶ skipped</span>
                <button
                  onClick={onSkipVideo}
                  title="Un-skip (reset to needs attention)"
                  style={{
                    background: 'transparent',
                    border: '1px solid #333',
                    borderRadius: 4,
                    color: '#555',
                    fontSize: 10,
                    padding: '1px 6px',
                    cursor: 'pointer',
                  }}
                >
                  ↩ un-skip
                </button>
              </div>
            ) : (
              // undefined or string — show the editable input + skip + retry
              <div style={{ display: 'flex', alignItems: 'center', gap: 4, marginTop: 4 }}>
                <input
                  value={editVideoId}
                  onChange={(e) => setEditVideoId(e.target.value)}
                  onBlur={handleVideoIdBlur}
                  placeholder="YouTube ID or URL"
                  title="Paste a YouTube video ID or URL (e.g. dQw4w9WgXcQ)"
                  style={{
                    background: song.youtubeVideoId === undefined ? 'rgba(239,68,68,0.08)' : '#252525',
                    border: `1px solid ${videoBorderColor}`,
                    borderRadius: 4,
                    color: song.youtubeVideoId === undefined ? '#fca5a5' : '#aaa',
                    fontSize: 10,
                    padding: '2px 5px',
                    width: 110,
                    boxSizing: 'border-box',
                    outline: 'none',
                    fontFamily: 'monospace',
                  }}
                />
                <button
                  onClick={onSkipVideo}
                  title="Skip — exclude this song from the playlist"
                  style={{
                    background: 'transparent',
                    border: '1px solid #333',
                    borderRadius: 4,
                    color: '#555',
                    fontSize: 10,
                    padding: '1px 6px',
                    cursor: 'pointer',
                    flexShrink: 0,
                  }}
                >
                  Skip
                </button>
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
              className="flex size-10 shrink-0 items-center justify-center sm:size-[26px]"
              style={{
                background: 'transparent',
                border: '1px solid rgba(255,255,255,0.12)',
                borderRadius: 5,
                color: '#888',
                cursor: 'pointer',
              }}
              onMouseEnter={(e) => (e.currentTarget.style.color = '#ef4444')}
              onMouseLeave={(e) => (e.currentTarget.style.color = '#888')}
              aria-label="Remove from set list"
            >
              <X size={15} />
            </button>
          </Tooltip>
          {/* Done — logs to history, then removes from the active set list */}
          <IconButton onClick={onDone} title="Done — mark as played and log to history" active={isDone} activeColor="#22c55e">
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
        <div
          style={{
            position: 'absolute',
            left: 12,
            right: 12,
            bottom: -18,
            fontSize: 11,
            color: '#f87171',
          }}
        >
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
  const { songs, connectionStatus, addSong, removeSong, moveSongUp, moveSongDown, moveSongFirst, reorderSongs, replaceSongs, toggleSecret, setAllSecret, updateSong, batchUpdateVideoIds, refresh } = useSetlistSongs();

  // Manual refresh — iOS can leave the PWA's realtime websocket dead after backgrounding,
  // otherwise requiring a full app restart to see changes made from another device.
  const [refreshing, setRefreshing] = useState(false);
  async function handleRefresh() {
    setRefreshing(true);
    try {
      await refresh();
    } finally {
      setRefreshing(false);
    }
  }

  // Track which row (by song id) is currently open for inline editing.
  // Only one row can be in edit mode at a time.
  const [editingId, setEditingId] = useState<string | null>(null);

  // Set List History — "Done" button state
  const { logSongPlayed } = useSongHistory();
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
    <div
      className="p-4 sm:p-6 md:p-8"
      style={{
        minHeight: '100vh',
        background: '#111',
        color: '#fff',
        fontFamily: 'system-ui, -apple-system, sans-serif',
        boxSizing: 'border-box',
      }}
    >
      {/* overscroll-behavior (iOS Safari 16+) suppresses the rubber-band bounce itself;
          the dark background is a fallback so any residual/older-iOS bounce shows dark
          instead of the browser's default white. */}
      <style>{`html, body { width: 100%; height: 100%; background: #111; overscroll-behavior: none; }`}</style>
      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
        <h1 style={{ margin: 0, fontSize: 20, fontWeight: 700 }}>Set List Control Panel</h1>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <ConnectionDot status={connectionStatus} />
          <Tooltip label="Refresh set list">
            <button
              onClick={handleRefresh}
              disabled={refreshing}
              aria-label="Refresh set list"
              className="flex size-9 shrink-0 items-center justify-center sm:size-[26px]"
              style={{
                background: 'transparent',
                border: '1px solid rgba(255,255,255,0.12)',
                borderRadius: 5,
                color: '#aaa',
                cursor: refreshing ? 'default' : 'pointer',
              }}
            >
              <RefreshCw size={14} className={refreshing ? 'animate-spin' : ''} />
            </button>
          </Tooltip>
        </div>
      </div>

      {/* Helper note */}
      <p style={{ margin: '0 0 22px', fontSize: 12, color: '#666', lineHeight: 1.5 }}>
        This list always feeds the <strong style={{ color: '#888' }}>Up Next</strong> overlay.
        It also feeds the <strong style={{ color: '#888' }}>Now Playing</strong> overlay when that
        URL includes <code style={{ color: '#aaa' }}>?mode=setlist</code>.
      </p>

      {/* Search input */}
      <div style={{ position: 'relative', marginBottom: 6 }}>
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search for a track to add…"
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          style={{
            width: '100%',
            background: '#1e1e1e',
            border: '1px solid #333',
            borderRadius: 8,
            color: '#fff',
            fontSize: 16, // ≥16px prevents iOS Safari from auto-zooming the viewport
            padding: '10px 12px',
            boxSizing: 'border-box',
            outline: 'none',
          }}
        />
        {isLoading && (
          <span
            style={{
              position: 'absolute',
              right: 12,
              top: '50%',
              transform: 'translateY(-50%)',
              fontSize: 12,
              color: '#666',
            }}
          >
            Searching…
          </span>
        )}
      </div>

      {/* Storefront select */}
      <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 6, marginBottom: 8 }}>
        <label htmlFor="search-store" style={{ fontSize: 11, color: '#666' }}>
          Storefront
        </label>
        <select
          id="search-store"
          value={searchStore}
          onChange={(e) => setSearchStore(e.target.value as SearchStore)}
          title="Search results come from the UK store by default. If a Japanese track isn't found by its English title, switch to the JP store and search its native title instead."
          style={{
            fontSize: 11,
            padding: '4px 8px',
            borderRadius: 6,
            border: '1px solid #333',
            background: '#1e1e1e',
            color: '#ccc',
            cursor: 'pointer',
          }}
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
        <div style={{ fontSize: 12, color: '#ef4444', marginBottom: 8 }}>{error}</div>
      )}

      {/* Search results dropdown */}
      {results.length > 0 && (
        <ul
          style={{
            listStyle: 'none',
            margin: '0 0 20px',
            padding: 0,
            background: '#1a1a1a',
            borderRadius: 10,
            border: '1px solid #2a2a2a',
            overflow: 'hidden',
          }}
        >
          {results.map((track) => (
            <li key={track.trackId}>
              <button
                onClick={() => handleSelect(track)}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 12,
                  width: '100%',
                  background: 'transparent',
                  border: 'none',
                  borderBottom: '1px solid #222',
                  padding: '10px 12px',
                  cursor: 'pointer',
                  textAlign: 'left',
                  color: '#fff',
                  touchAction: 'manipulation', // removes 300ms tap delay on mobile
                }}
                onMouseEnter={(e) => (e.currentTarget.style.background = '#252525')}
                onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}>
                <img
                  src={track.artworkUrl100}
                  alt=""
                  style={{ width: 40, height: 40, borderRadius: 5, objectFit: 'cover', flexShrink: 0 }}
                />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div
                    style={{
                      fontSize: 13,
                      fontWeight: 600,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {track.trackName}
                  </div>
                  <div
                    style={{
                      fontSize: 12,
                      color: '#888',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {track.artistName}
                  </div>
                </div>
                <span style={{ fontSize: 11, color: '#555', flexShrink: 0 }}>+ Add</span>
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
        style={{ display: 'none' }}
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
          <GenerateSetlistPanel currentSongs={songs} onReplaceSongs={replaceSongs} />
        </div>
      )}

      {/* Rediscover panel */}
      {rediscoverOpen && (
        <div style={{ marginBottom: 14 }}>
          <RediscoverPanel currentSongs={songs} onAddSong={addSong} />
        </div>
      )}

      {/* Generated URL preview */}
      {generatedUrl && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
          <a
            href={generatedUrl}
            target="_blank"
            rel="noopener noreferrer"
            style={{
              fontSize: 11,
              color: '#f87171',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
              flex: 1,
              minWidth: 0,
            }}
          >
            {generatedUrl}
          </a>
          <button
            onClick={() => setGeneratedUrl(null)}
            title="Clear link"
            style={{
              background: 'transparent',
              border: 'none',
              color: '#555',
              fontSize: 14,
              cursor: 'pointer',
              flexShrink: 0,
              padding: '0 2px',
              lineHeight: 1,
            }}
          >
            ×
          </button>
        </div>
      )}

      {/* YouTube error / truncation notice */}
      {youtubeError && (
        <div style={{ fontSize: 12, color: '#f87171', marginBottom: 8 }}>{youtubeError}</div>
      )}

      {/* YouTube unresolved songs warning */}
      {youtubeFailed.length > 0 && (
        <div
          style={{
            background: 'rgba(239,68,68,0.08)',
            border: '1px solid rgba(239,68,68,0.25)',
            borderRadius: 8,
            padding: '10px 12px',
            marginBottom: 12,
            fontSize: 12,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
            <span style={{ color: '#f87171', fontWeight: 600 }}>
              These songs aren't in the playlist yet:
            </span>
            <button
              onClick={() => setYoutubeFailed([])}
              title="Dismiss"
              style={{
                background: 'transparent',
                border: 'none',
                color: '#7f3333',
                fontSize: 16,
                lineHeight: 1,
                cursor: 'pointer',
                padding: '0 2px',
                flexShrink: 0,
              }}
            >
              ×
            </button>
          </div>
          <ul style={{ margin: 0, padding: '0 0 0 16px', color: '#aaa', lineHeight: 1.7 }}>
            {youtubeFailed.map((s) => (
              <li key={s.id}>
                {s.title} — {s.artist}
              </li>
            ))}
          </ul>
          <div style={{ color: '#666', marginTop: 6 }}>
            Enter a YouTube ID or URL in each row, or click Skip to exclude them.
          </div>
        </div>
      )}

      {/* Import error */}
      {importError && (
        <div style={{ fontSize: 12, color: '#ef4444', marginBottom: 10 }}>{importError}</div>
      )}

      {/* Import confirmation prompt */}
      {pendingImport && (
        <div
          style={{
            background: '#1a1a1a',
            border: '1px solid #333',
            borderRadius: 10,
            padding: '14px 16px',
            marginBottom: 14,
            fontSize: 13,
          }}
        >
          <div style={{ marginBottom: 12, color: '#ccc' }}>
            Import <strong style={{ color: '#fff' }}>{pendingImport.count} song{pendingImport.count !== 1 ? 's' : ''}</strong> — what would you like to do?
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              onClick={() => handleImportConfirm('overwrite')}
              style={{
                background: '#ef4444',
                border: 'none',
                borderRadius: 6,
                color: '#fff',
                fontSize: 12,
                padding: '6px 14px',
                cursor: 'pointer',
                fontWeight: 600,
              }}
            >
              Overwrite current list
            </button>
            <button
              onClick={() => handleImportConfirm('add')}
              style={{
                background: '#22c55e',
                border: 'none',
                borderRadius: 6,
                color: '#fff',
                fontSize: 12,
                padding: '6px 14px',
                cursor: 'pointer',
                fontWeight: 600,
              }}
            >
              Add to existing list
            </button>
            <button
              onClick={() => setPendingImport(null)}
              style={{
                background: 'transparent',
                border: '1px solid #444',
                borderRadius: 6,
                color: '#888',
                fontSize: 12,
                padding: '6px 14px',
                cursor: 'pointer',
              }}
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Set list */}
      {songs.length === 0 ? (
        <div
          style={{
            textAlign: 'center',
            color: '#444',
            fontSize: 13,
            padding: '32px 0',
            border: '1px dashed #2a2a2a',
            borderRadius: 10,
          }}
        >
          Your set list is empty — search above to add songs.
        </div>
      ) : (
        <DndContext sensors={sensors} onDragEnd={handleDragEnd}>
          <SortableContext items={songs.map((s) => s.id)} strategy={verticalListSortingStrategy}>
            <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
              {songs.map((song, idx) => (
                <SortableSongRow
                  key={song.id}
                  song={song}
                  idx={idx}
                  isFirst={idx === 0}
                  isLast={idx === songs.length - 1}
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

