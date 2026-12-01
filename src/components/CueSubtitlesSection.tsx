import { useEffect, useRef, useState } from 'react';
import { Captions, FileText, Film, LoaderCircle, Minus, Plus, RotateCcw, Trash2, X } from 'lucide-react';
import { buildOverlayUrl, formatCueTime, type ObsConnection } from '../lib/cueSheet';
import { isVideoFile, VIDEO_FILE_ACCEPT } from '../lib/videoChapters';
import { RipCancelledError, ripSubtitles, type RipJob, type RipResult } from '../lib/ripSubtitles';
import {
  activeEvents,
  isPlaylistSubtitles,
  isSubtitleFile,
  shownTracks,
  styleCounts,
  SUBTITLE_FILE_ACCEPT,
  toSubtitleStyle,
  trackLabel,
} from '../lib/subtitles';
import { mediaCursorNow, type MediaStatus } from '../hooks/useObs';
import type { CueSubtitles, SubtitleStyle, SubtitleTrack } from '../types/subtitles';
import { CueSubtitleStyleEditor } from './CueSubtitleStyleEditor';
import {
  ARMED_BUTTON,
  CopyField,
  DANGER_BUTTON,
  GHOST_BUTTON,
  PANEL,
  PRIMARY_BUTTON,
  SectionLabel,
} from './cuePanelUi';
import { useConfirm } from '../hooks/useConfirm';
import type { MusicFolder } from '../hooks/useMusicFolder';
import type { Cue } from '../types/cue';
import { PlaylistSubtitleSongs } from './PlaylistSubtitleSongs';

const OFFSET_STEP_MS = 100;
/** Offset clicks and style drags are batched: the whole subtitle set is rewritten in OBS on each save. */
const SETTINGS_SAVE_DELAY_MS = 400;
const PREVIEW_TICK_MS = 250;

const ICON_BUTTON =
  'flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md border border-[#2a2a2a] bg-[#111] text-[#888] enabled:hover:text-white disabled:cursor-default disabled:opacity-40';

const STYLE_CHIP_BASE =
  'flex cursor-pointer items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold disabled:cursor-default disabled:opacity-40';
const STYLE_CHIP_ON = `${STYLE_CHIP_BASE} border-white/20 text-[#ddd]`;
const STYLE_CHIP_OFF = `${STYLE_CHIP_BASE} border-[#2a2a2a] text-[#666] line-through`;

interface Draft {
  rip: RipResult;
  selected: Set<string>;
  hidden: Record<string, string[]>;
}

function formatOffset(ms: number): string {
  if (ms === 0) return '0.0 s';
  return `${ms > 0 ? '+' : '−'}${(Math.abs(ms) / 1000).toFixed(1)} s`;
}

function toggle(list: string[], value: string): string[] {
  return list.includes(value) ? list.filter((v) => v !== value) : [...list, value];
}

/** Style on/off chips for one track. Hidden styles aren't shown on the overlay. */
function StyleToggles({
  track,
  hidden,
  disabled,
  onChange,
}: {
  readonly track: SubtitleTrack;
  readonly hidden: string[];
  readonly disabled?: boolean;
  readonly onChange: (hidden: string[]) => void;
}) {
  const styles = styleCounts(track.events);
  if (styles.length < 2) return null;
  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
      <span className="text-[11px] text-[#666]">Styles:</span>
      {styles.map(({ style, count }) => {
        const off = hidden.includes(style);
        return (
          <button
            key={style}
            type="button"
            disabled={disabled}
            onClick={() => onChange(toggle(hidden, style))}
            title={off ? `Show ${style} lines` : `Hide ${style} lines`}
            className={off ? STYLE_CHIP_OFF : STYLE_CHIP_ON}
          >
            {style} <span className="font-normal text-[#777]">{count}</span>
          </button>
        );
      })}
    </div>
  );
}

/** Re-renders every `ms` while `active`, for the live line preview. */
function useTick(active: boolean, ms: number) {
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => setTick((n) => n + 1), ms);
    return () => clearInterval(id);
  }, [active, ms]);
}

export interface CueSubtitlesSectionProps {
  /** OBS connection for the overlay URLs. A remote helper has none, so their panel shows no URLs. */
  conn?: ObsConnection;
  connected: boolean;
  /** The show video OBS plays, which the subtitle overlay follows. */
  sourceName: string;
  media: MediaStatus | null;
  subtitles: CueSubtitles | null;
  saveSubtitles: (subtitles: CueSubtitles | null) => Promise<void>;
  /**
   * Playlist shows: each song's subtitles come from the subtitle file next to it in the
   * music folder, instead of one file for the whole show.
   */
  playlist?: { cues: ReadonlyArray<Cue>; folder: MusicFolder };
}

/**
 * Rips the soft subtitles out of the show video (or reads a subtitle file), stores them in
 * OBS, and hands out `/cue/subtitles` browser-source URLs that follow the video's position.
 * In a playlist show it loads each song's own subtitle file from the music folder instead.
 */
export function CueSubtitlesSection({
  conn,
  connected,
  sourceName,
  media,
  subtitles: stored,
  saveSubtitles,
  playlist,
}: CueSubtitlesSectionProps) {
  // Each kind of show only uses its own kind of subtitles; the other kind is treated as none.
  const playlistKind = isPlaylistSubtitles(stored);
  const subtitles = playlist ? (playlistKind ? stored : null) : playlistKind ? null : stored;
  const foreign = Boolean(playlist && stored && !playlistKind);
  const cues = playlist?.cues;
  const tracks = subtitles ? shownTracks(subtitles, cues) : [];
  const videoRef = useRef<HTMLInputElement>(null);
  const subFileRef = useRef<HTMLInputElement>(null);
  const jobRef = useRef<RipJob | null>(null);
  const [reading, setReading] = useState<{ fileName: string; fraction: number } | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [saving, setSaving] = useState(false);
  const { armed, confirm } = useConfirm();

  useEffect(() => () => jobRef.current?.cancel(), []);

  async function readFile(file: File) {
    if (!isVideoFile(file) && !isSubtitleFile(file)) {
      setError(`${file.name} isn't a video or a .ass / .srt / .vtt file.`);
      return;
    }
    setError(null);
    setDraft(null);
    setReading({ fileName: file.name, fraction: 0 });
    const job = ripSubtitles(file, (fraction) => setReading({ fileName: file.name, fraction }));
    jobRef.current = job;
    try {
      const rip = await job.promise;
      if (!rip.tracks.length) {
        setError(
          rip.imageTracks.length
            ? `${file.name} only has image subtitles (${rip.imageTracks.map((t) => t.codecId).join(', ')}), which can't be read as text.`
            : `No text subtitles found in ${file.name}.`,
        );
        return;
      }
      setDraft({
        rip,
        selected: new Set(rip.tracks.map((t) => t.id)),
        hidden: Object.fromEntries(rip.tracks.map((t) => [t.id, subtitles?.hiddenStyles[t.id] ?? []])),
      });
    } catch (err) {
      if (err instanceof RipCancelledError) return;
      const message = err instanceof Error ? err.message : String(err);
      setError(
        isVideoFile(file) && !/\.(mkv|webm)$/i.test(file.name)
          ? `${message} For an MP4, extract the subtitles with ffmpeg (ffmpeg -i show.mp4 -map 0:s:0 subs.srt) and drop the .srt here.`
          : message,
      );
    } finally {
      if (jobRef.current === job) jobRef.current = null;
      setReading(null);
    }
  }

  function cancelRead() {
    jobRef.current?.cancel();
  }

  async function run(action: () => Promise<void>): Promise<boolean> {
    setError(null);
    setSaving(true);
    try {
      await action();
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Saving to OBS failed');
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function saveDraft() {
    if (!draft) return;
    const tracks = draft.rip.tracks.filter((t) => draft.selected.has(t.id));
    const hiddenStyles = Object.fromEntries(tracks.map((t) => [t.id, draft.hidden[t.id] ?? []]));
    const ok = await run(() =>
      saveSubtitles({
        fileName: draft.rip.fileName,
        offsetMs: subtitles?.offsetMs ?? 0,
        tracks,
        hiddenStyles,
        ...(subtitles?.style ? { style: subtitles.style } : {}),
      }),
    );
    if (ok) setDraft(null);
  }

  // ── Offset and style: shown at once, saved to OBS together after the changes settle ──
  const [pending, setPending] = useState<{ offsetMs?: number; style?: SubtitleStyle } | null>(null);
  const offsetMs = pending?.offsetMs ?? subtitles?.offsetMs ?? 0;
  const style = pending?.style ?? toSubtitleStyle(subtitles?.style);
  const setPendingOffset = (ms: number) => setPending((p) => ({ ...p, offsetMs: ms }));
  const setPendingStyle = (next: SubtitleStyle) => setPending((p) => ({ ...p, style: next }));
  useEffect(() => {
    if (pending === null || !subtitles) return;
    const offsetSaved = pending.offsetMs === undefined || pending.offsetMs === subtitles.offsetMs;
    const styleSaved =
      pending.style === undefined || JSON.stringify(pending.style) === JSON.stringify(toSubtitleStyle(subtitles.style));
    if (offsetSaved && styleSaved) {
      setPending(null);
      return;
    }
    const id = setTimeout(() => {
      saveSubtitles({ ...subtitles, ...pending }).catch((err: unknown) => {
        setError(err instanceof Error ? err.message : 'Saving to OBS failed');
        setPending(null);
      });
    }, SETTINGS_SAVE_DELAY_MS);
    return () => clearTimeout(id);
  }, [pending, subtitles, saveSubtitles]);

  /**
   * Video: deletes the subtitles. Playlist: unloads every song's file and keeps them off, so
   * they aren't loaded again by themselves (Reload from folder brings them back).
   */
  function removeAll(): Promise<void> {
    if (!playlist || !subtitles) return saveSubtitles(null);
    const paths = [...new Set(playlist.cues.flatMap((c) => (c.file?.path.trim() ? [c.file.path] : [])))];
    return saveSubtitles({ ...subtitles, songs: [], ignored: [...(subtitles.ignored ?? []), ...paths] });
  }

  function saveHidden(trackId: string, hidden: string[]) {
    if (!subtitles) return;
    void run(() => saveSubtitles({ ...subtitles, hiddenStyles: { ...subtitles.hiddenStyles, [trackId]: hidden } }));
  }

  // Lines up the preview with the URL field's input; without URLs there's nothing to line up with.
  const indent = conn ? 'ml-[92px]' : '';

  const playing = media?.state === 'playing';
  useTick(Boolean(subtitles) && !draft && playing, PREVIEW_TICK_MS);
  const cursorMs = media && media.state !== 'stopped' ? mediaCursorNow(media) - offsetMs : null;
  const previewTrack = tracks[0];
  const previewEvents =
    subtitles && previewTrack && cursorMs !== null
      ? activeEvents(previewTrack.events, cursorMs, new Set(subtitles.hiddenStyles[previewTrack.id] ?? []))
      : [];

  const dropZone = (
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
        if (file && !reading) void readFile(file);
      }}
      className={`flex flex-col items-center gap-2 rounded-lg border border-dashed px-4 py-5 text-center ${
        dragging ? 'border-white/40 bg-white/[0.04]' : 'border-[#2a2a2a] bg-transparent'
      }`}
    >
      {reading ? (
        <div className="flex w-full max-w-[420px] flex-col items-center gap-2">
          <p className="m-0 flex items-center gap-2 text-[13px] text-[#aaa]">
            <LoaderCircle size={15} className="animate-spin" />
            Reading subtitles from {reading.fileName}… {Math.round(reading.fraction * 100)}%
          </p>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#2a2a2a]">
            <div
              className="h-full origin-left bg-white/60 transition-transform"
              style={{ transform: `scaleX(${reading.fraction})` }}
            />
          </div>
          <button type="button" onClick={cancelRead} className={GHOST_BUTTON}>
            <X size={14} />
            Cancel
          </button>
        </div>
      ) : (
        <>
          <p className="m-0 text-[13px] text-[#aaa]">
            Drop the show video to rip its subtitles, or a subtitle file
          </p>
          <div className="flex flex-wrap justify-center gap-2">
            <button type="button" onClick={() => videoRef.current?.click()} className={GHOST_BUTTON}>
              <Film size={14} />
              Rip from video
            </button>
            <button type="button" onClick={() => subFileRef.current?.click()} className={GHOST_BUTTON}>
              <FileText size={14} />
              Subtitle file
            </button>
          </div>
          <p className="m-0 text-xs text-[#666]">
            Text subtitle tracks (ASS / SSA / SRT / WebVTT) in an MKV or WebM, or a .ass / .srt / .vtt file. The file is
            read on this computer and never uploaded. Image subtitles (Blu-ray PGS) can&apos;t be read.
          </p>
        </>
      )}
      {[
        { ref: videoRef, accept: VIDEO_FILE_ACCEPT },
        { ref: subFileRef, accept: SUBTITLE_FILE_ACCEPT },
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
    </div>
  );

  return (
    <section className={PANEL}>
      <SectionLabel>Subtitles</SectionLabel>

      {playlist && (
        <div className="mb-4">
          <PlaylistSubtitleSongs
            cues={playlist.cues}
            folder={playlist.folder}
            connected={connected}
            subtitles={stored}
            foreign={foreign}
            saveSubtitles={saveSubtitles}
          />
        </div>
      )}

      {draft ? (
        <div>
          <p className="m-0 mb-2 text-[13px] text-[#aaa]">
            <strong className="text-white">{draft.rip.fileName}</strong> · {draft.rip.tracks.length}{' '}
            {draft.rip.tracks.length === 1 ? 'track' : 'tracks'}. Pick the ones to keep.
          </p>
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {draft.rip.tracks.map((track) => {
              const on = draft.selected.has(track.id);
              return (
                <li key={track.id} className="rounded-md border border-[#2a2a2a] bg-[#111] p-2.5">
                  <label className="flex cursor-pointer items-center gap-2 text-[13px] text-white">
                    <input
                      type="checkbox"
                      checked={on}
                      onChange={() => {
                        const selected = new Set(draft.selected);
                        if (on) selected.delete(track.id);
                        else selected.add(track.id);
                        setDraft({ ...draft, selected });
                      }}
                    />
                    <span className="font-semibold">{trackLabel(track)}</span>
                    <span className="text-xs text-[#888]">{track.events.length} lines</span>
                  </label>
                  <div className="mt-1 pl-6 text-xs text-[#888]">
                    {track.events.slice(0, 2).map((e) => (
                      <div key={`${e.startMs}-${e.text}`} className="truncate">
                        <span className="mr-2 font-mono text-[#666]">{formatCueTime(e.startMs)}</span>
                        {e.text.replace(/\n/g, ' / ')}
                      </div>
                    ))}
                    <StyleToggles
                      track={track}
                      hidden={draft.hidden[track.id] ?? []}
                      disabled={!on}
                      onChange={(hidden) => setDraft({ ...draft, hidden: { ...draft.hidden, [track.id]: hidden } })}
                    />
                  </div>
                </li>
              );
            })}
          </ul>
          {draft.rip.imageTracks.length > 0 && (
            <p className="m-0 mt-2 text-xs text-[#666]">
              Skipped {draft.rip.imageTracks.length} image-based{' '}
              {draft.rip.imageTracks.length === 1 ? 'track' : 'tracks'} (
              {[...new Set(draft.rip.imageTracks.map((t) => t.codecId))].join(', ')}), which can&apos;t be read as text.
            </p>
          )}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={!connected || saving || draft.selected.size === 0}
              onClick={() => void saveDraft()}
              className={PRIMARY_BUTTON}
            >
              <Captions size={14} />
              {subtitles ? 'Replace subtitles in OBS' : 'Save to OBS'}
            </button>
            <button type="button" onClick={() => setDraft(null)} className={GHOST_BUTTON}>
              <X size={14} />
              Cancel
            </button>
            <span className="text-xs text-[#888]">
              Every open subtitle overlay switches to these at once.
            </span>
          </div>
        </div>
      ) : (
        <>
          {subtitles && (
            <div className="mb-3">
              {!playlist && (
                <p className="m-0 mb-2 text-[13px] text-[#aaa]">
                  <strong className="text-white">{subtitles.fileName || 'Subtitles'}</strong> · {subtitles.tracks.length}{' '}
                  {subtitles.tracks.length === 1 ? 'track' : 'tracks'} in OBS
                  {!sourceName && <span className="text-amber-400"> · pick the show video above so they can follow it</span>}
                </p>
              )}

              <div className="mb-3 flex flex-wrap items-center gap-2">
                <span className="text-xs text-[#888]">Sync offset</span>
                <button
                  type="button"
                  disabled={!connected}
                  onClick={() => setPendingOffset(offsetMs - OFFSET_STEP_MS)}
                  aria-label="Show subtitles earlier"
                  title="Earlier (−0.1 s)"
                  className={ICON_BUTTON}
                >
                  <Minus size={14} />
                </button>
                <span className="w-[64px] text-center font-mono text-[13px] text-white tabular-nums">
                  {formatOffset(offsetMs)}
                </span>
                <button
                  type="button"
                  disabled={!connected}
                  onClick={() => setPendingOffset(offsetMs + OFFSET_STEP_MS)}
                  aria-label="Show subtitles later"
                  title="Later (+0.1 s)"
                  className={ICON_BUTTON}
                >
                  <Plus size={14} />
                </button>
                <button
                  type="button"
                  disabled={!connected || offsetMs === 0}
                  onClick={() => setPendingOffset(0)}
                  aria-label="Reset the offset"
                  title="Reset"
                  className={ICON_BUTTON}
                >
                  <RotateCcw size={14} />
                </button>
                <span className="text-xs text-[#666]">Positive shows lines later. Applies to every overlay.</span>
              </div>

              <div className="flex flex-col gap-3">
                {tracks.map((track) => {
                  const hidden = subtitles.hiddenStyles[track.id] ?? [];
                  const now =
                    cursorMs === null ? [] : activeEvents(track.events, cursorMs, new Set(hidden));
                  return (
                    <div key={track.id}>
                      <p className="m-0 mb-1 text-xs font-semibold text-[#ddd]">{trackLabel(track)}</p>
                      {conn && (
                        <CopyField
                          label={track.id}
                          value={buildOverlayUrl(window.location.origin, '/cue/subtitles', conn, `track=${track.id}`)}
                        />
                      )}
                      <div className={`mt-1 min-h-[18px] truncate text-xs text-[#888] ${indent}`}>
                        {now.length ? (
                          <span className="text-[#ddd]">{now.map((e) => e.text.replace(/\n/g, ' / ')).join('  ·  ')}</span>
                        ) : (
                          <span className="text-[#555]">
                            {cursorMs === null ? (playlist ? 'Playlist stopped' : 'Video stopped') : '—'}
                          </span>
                        )}
                      </div>
                      <div className={indent}>
                        <StyleToggles
                          track={track}
                          hidden={hidden}
                          disabled={!connected || saving}
                          onChange={(next) => saveHidden(track.id, next)}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="mt-4 border-t border-[#2a2a2a] pt-3">
                <SectionLabel>Style</SectionLabel>
                <CueSubtitleStyleEditor
                  style={style}
                  liveEvents={previewEvents}
                  disabled={!connected}
                  onChange={setPendingStyle}
                />
              </div>

              <div className="mt-4 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={!connected || saving}
                  onClick={() => confirm('remove-subtitles', () => void run(removeAll))}
                  className={armed === 'remove-subtitles' ? ARMED_BUTTON : DANGER_BUTTON}
                >
                  <Trash2 size={14} />
                  {armed === 'remove-subtitles' ? 'Click again to remove' : playlist ? 'Remove all song subtitles' : 'Remove subtitles'}
                </button>
              </div>
            </div>
          )}
          {!playlist && dropZone}
        </>
      )}

      {error && <p className="mt-2 mb-0 text-xs text-red-400">{error}</p>}
      <p className="mt-2 mb-0 text-xs text-[#888]">
        In OBS add each URL as a Browser source (1920×1080) {playlist ? 'at the top of each scene that shows them' : 'above the show video in the same scene'}. Options before the{' '}
        <code>#</code>, for that overlay only: <code>&amp;pos=top</code>, <code>&amp;size=56</code>,{' '}
        <code>&amp;box=1</code> (or <code>0</code>) override the style above; <code>&amp;offset=-200</code> adds to the
        sync offset.
      </p>
    </section>
  );
}
