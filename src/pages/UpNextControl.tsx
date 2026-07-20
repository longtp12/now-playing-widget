import React, { useState } from 'react';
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
import { useTrackSearch } from '../hooks/useTrackSearch';
import type { ItunesTrack, SetlistSong } from '../types/upnext';

/** Replace 100x100 thumbnail with 600x600 for higher-res artwork. */
function upgradeArtUrl(url: string): string {
  return url.replace('100x100', '600x600');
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
    <button
      onClick={onClick}
      disabled={disabled}
      style={{
        background: 'transparent',
        border: '1px solid rgba(255,255,255,0.12)',
        borderRadius: 5,
        color: disabled ? '#444' : '#aaa',
        fontSize: 12,
        width: 26,
        height: 26,
        cursor: disabled ? 'default' : 'pointer',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
      }}
    >
      {direction === 'up' && '↑'}
      {direction === 'down' && '↓'}
      {direction === 'first' && '↑↑'}
    </button>
  );
}

function SortableSongRow({
  song,
  idx,
  isFirst,
  isLast,
  onMoveFirst,
  onMoveUp,
  onMoveDown,
  onRemove,
}: {
  readonly song: SetlistSong;
  readonly idx: number;
  readonly isFirst: boolean;
  readonly isLast: boolean;
  readonly onMoveFirst: () => void;
  readonly onMoveUp: () => void;
  readonly onMoveDown: () => void;
  readonly onRemove: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: song.id });

  const rowStyle: React.CSSProperties = {
    display: 'flex',
    alignItems: 'center',
    gap: 10,
    background: '#1a1a1a',
    borderRadius: 10,
    padding: '10px 12px',
    border: isDragging ? '1px solid #555' : '1px solid #2a2a2a',
    transform: CSS.Transform.toString(transform),
    transition,
    boxShadow: isDragging ? '0 8px 24px rgba(0,0,0,0.6)' : undefined,
    scale: isDragging ? '1.02' : undefined,
    zIndex: isDragging ? 10 : undefined,
    position: 'relative',
  };

  return (
    <li ref={setNodeRef} style={rowStyle}>
      {/* Drag handle */}
      <span
        {...attributes}
        {...listeners}
        style={{
          cursor: 'grab',
          color: '#444',
          fontSize: 16,
          lineHeight: 1,
          flexShrink: 0,
          display: 'flex',
          alignItems: 'center',
          padding: '2px 4px',
          borderRadius: 4,
          touchAction: 'none',
        }}
        aria-label="Drag to reorder"
        onMouseEnter={(e) => (e.currentTarget.style.color = '#888')}
        onMouseLeave={(e) => (e.currentTarget.style.color = '#444')}
      >
        ⠿
      </span>

      {/* Position label */}
      <span
        style={{
          fontSize: 10,
          color: '#555',
          fontWeight: 600,
          letterSpacing: '0.05em',
          textTransform: 'uppercase',
          minWidth: 22,
          flexShrink: 0,
        }}
      >
        {idx + 1}
      </span>

      {/* Artwork */}
      {song.artUrl ? (
        <img
          src={song.artUrl}
          alt=""
          style={{ width: 40, height: 40, borderRadius: 6, objectFit: 'cover', flexShrink: 0 }}
        />
      ) : (
        <div style={{ width: 40, height: 40, borderRadius: 6, background: '#2a2a2a', flexShrink: 0 }} />
      )}

      {/* Title / Artist */}
      <div style={{ flex: 1, minWidth: 0 }}>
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
      </div>

      {/* Controls */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
        <ArrowButton direction="first" disabled={isFirst} onClick={onMoveFirst} />
        <ArrowButton direction="up" disabled={isFirst} onClick={onMoveUp} />
        <ArrowButton direction="down" disabled={isLast} onClick={onMoveDown} />
        <button
          onClick={onRemove}
          style={{
            background: 'transparent',
            border: '1px solid rgba(255,255,255,0.12)',
            borderRadius: 5,
            color: '#888',
            fontSize: 14,
            width: 26,
            height: 26,
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            flexShrink: 0,
          }}
          onMouseEnter={(e) => (e.currentTarget.style.color = '#ef4444')}
          onMouseLeave={(e) => (e.currentTarget.style.color = '#888')}
          aria-label="Remove"
        >
          ×
        </button>
      </div>
    </li>
  );
}

export function UpNextControl() {
  const [query, setQuery] = useState('');
  const { songs, connectionStatus, addSong, removeSong, moveSongUp, moveSongDown, moveSongFirst, reorderSongs } = useSetlistSongs();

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
  const { results, isLoading, error } = useTrackSearch(query);

  const handleSelect = (track: ItunesTrack) => {
    addSong({
      title: track.trackName,
      artist: track.artistName,
      album: track.collectionName ?? '',
      artUrl: upgradeArtUrl(track.artworkUrl100),
    });
    setQuery('');
  };

  return (
    <div
      style={{
        minHeight: '100vh',
        background: '#111',
        color: '#fff',
        fontFamily: 'system-ui, -apple-system, sans-serif',
        padding: '32px 24px',
        boxSizing: 'border-box',
      }}
    >
      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
        <h1 style={{ margin: 0, fontSize: 20, fontWeight: 700 }}>Set List Control Panel</h1>
        <ConnectionDot status={connectionStatus} />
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
                  onMoveFirst={() => moveSongFirst(song.id)}
                  onMoveUp={() => moveSongUp(song.id)}
                  onMoveDown={() => moveSongDown(song.id)}
                  onRemove={() => removeSong(song.id)}
                />
              ))}
            </ul>
          </SortableContext>
        </DndContext>
      )}
    </div>
  );
}

