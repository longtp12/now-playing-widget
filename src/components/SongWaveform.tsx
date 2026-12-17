import { useCallback, useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';
import { AudioWaveform, FlagTriangleRight, LoaderCircle, Pause, Play, Trash2 } from 'lucide-react';
import { SCENE_COUNT, amperoStepAt, describeChange, keepChangeValid, patchLabel, toneAt } from '../lib/ampero';
import { formatCueTime } from '../lib/cueSheet';
import { useAmperoContext } from '../hooks/useAmpero';
import { usePreviewVolume } from '../hooks/usePreviewVolume';
import type { AmperoChange, AmperoTone } from '../types/ampero';
import { PatchSelect, SceneChips } from './amperoInputs';

const BUCKETS = 1200;
const HEIGHT = 80;
/** A drag shorter than this is a click (select the flag), not a move. */
const DRAG_PX = 3;

const SMALL_BUTTON =
  'flex cursor-pointer items-center gap-1 rounded-md border bg-transparent px-2 py-1 text-[11px] font-semibold disabled:cursor-default disabled:opacity-40';
const SMALL_GHOST = `${SMALL_BUTTON} border-white/15 text-[#aaa] enabled:hover:text-white`;
const FLAG_BASE =
  'absolute top-0 bottom-0 left-[var(--x)] z-10 flex w-0 cursor-grab touch-none flex-col items-start border-l-2 active:cursor-grabbing';
const FLAG_ON = `${FLAG_BASE} border-amber-300`;
const FLAG_SCENE = `${FLAG_BASE} border-sky-400`;
const FLAG_PATCH = `${FLAG_BASE} border-violet-400`;
const FLAG_LABEL_BASE = 'flex items-center gap-0.5 rounded-r px-1 py-px text-[10px] font-bold whitespace-nowrap';
const FLAG_LABEL_ON = `${FLAG_LABEL_BASE} bg-amber-300 text-black`;
const FLAG_LABEL_SCENE = `${FLAG_LABEL_BASE} bg-sky-400 text-black`;
const FLAG_LABEL_PATCH = `${FLAG_LABEL_BASE} bg-violet-400 text-black`;

/** Loudest sample per slice of the song, 0–1, from every channel. */
async function readPeaks(file: File): Promise<{ peaks: Float32Array; durationMs: number }> {
  const ctx = new AudioContext();
  try {
    const audio = await ctx.decodeAudioData(await file.arrayBuffer());
    const peaks = new Float32Array(BUCKETS);
    const size = Math.max(1, Math.floor(audio.length / BUCKETS));
    for (let c = 0; c < audio.numberOfChannels; c++) {
      const data = audio.getChannelData(c);
      for (let b = 0; b < BUCKETS; b++) {
        let max = 0;
        const end = Math.min(data.length, (b + 1) * size);
        for (let i = b * size; i < end; i++) {
          const v = Math.abs(data[i]);
          if (v > max) max = v;
        }
        if (max > peaks[b]) peaks[b] = max;
      }
    }
    let top = 0;
    for (const p of peaks) top = Math.max(top, p);
    if (top > 0) for (let b = 0; b < BUCKETS; b++) peaks[b] /= top;
    return { peaks, durationMs: audio.duration * 1000 };
  } finally {
    void ctx.close();
  }
}

function draw(canvas: HTMLCanvasElement, peaks: Float32Array, playedFraction: number) {
  const dpr = window.devicePixelRatio || 1;
  const width = canvas.clientWidth;
  if (canvas.width !== Math.round(width * dpr)) canvas.width = Math.round(width * dpr);
  if (canvas.height !== Math.round(HEIGHT * dpr)) canvas.height = Math.round(HEIGHT * dpr);
  const g = canvas.getContext('2d');
  if (!g) return;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, width, HEIGHT);
  const mid = HEIGHT / 2;
  for (let x = 0; x < width; x++) {
    const from = Math.floor((x / width) * peaks.length);
    const to = Math.max(from + 1, Math.floor(((x + 1) / width) * peaks.length));
    let p = 0;
    for (let i = from; i < to; i++) p = Math.max(p, peaks[i]);
    const h = Math.max(1, p * (HEIGHT - 6));
    g.fillStyle = x / width <= playedFraction ? '#7dd3fc' : '#4a4a4a';
    g.fillRect(x, mid - h / 2, 1, h);
  }
}

/** "Patch A12-3 Lead, Scene 2" for a flag's tooltip. */
function flagTitle(change: AmperoChange, names: ReadonlyArray<string> | null): string {
  const parts: string[] = [];
  if (change.patch !== undefined) {
    const name = names?.[change.patch];
    parts.push(`Patch ${patchLabel(change.patch)}${name ? ` ${name}` : ''}`);
  }
  if (change.scene !== undefined) parts.push(`Scene ${change.scene + 1}`);
  else if (change.patch !== undefined) parts.push('its default scene');
  return parts.join(', ');
}

/**
 * A song's waveform with a player, for placing scene changes by ear: each change is a flag.
 * Click the waveform to move the playhead, double-click it (or "Flag here") to plant a flag,
 * drag a flag to move it, click a flag to pick its scene or delete it.
 */
export function SongWaveform({
  loadFile,
  tone,
  marks,
  onMarksChange,
  label,
}: {
  readonly loadFile: () => Promise<File>;
  /** The song's tone: the patch and start scene for "play the changes on the Ampero". */
  readonly tone: AmperoTone;
  readonly marks: AmperoChange[];
  readonly onMarksChange: (marks: AmperoChange[]) => void;
  readonly label: string;
}) {
  const ampero = useAmperoContext();
  const volume = usePreviewVolume();
  const [state, setState] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [error, setError] = useState<string | null>(null);
  const [peaks, setPeaks] = useState<Float32Array | null>(null);
  const [durationMs, setDurationMs] = useState(0);
  const [url, setUrl] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [positionMs, setPositionMs] = useState(0);
  const [selected, setSelected] = useState<number | null>(null);
  const [drag, setDrag] = useState<{ index: number; atMs: number } | null>(null);
  const [followPedal, setFollowPedal] = useState(false);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const stepKeyRef = useRef<string | null>(null);

  useEffect(
    () => () => {
      if (url) URL.revokeObjectURL(url);
    },
    [url],
  );

  async function load() {
    setState('loading');
    setError(null);
    try {
      const file = await loadFile();
      const { peaks: p, durationMs: d } = await readPeaks(file);
      setPeaks(p);
      setDurationMs(d);
      setUrl(URL.createObjectURL(file));
      setState('ready');
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : 'Couldn’t read this song');
      setState('error');
    }
  }

  // The page's preview fader.
  useEffect(() => {
    if (audioRef.current) audioRef.current.volume = volume;
  }, [volume, url]);

  // Redraw on resize and as the playhead moves.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !peaks) return;
    draw(canvas, peaks, durationMs ? positionMs / durationMs : 0);
  }, [peaks, positionMs, durationMs]);
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !peaks) return;
    const observer = new ResizeObserver(() => draw(canvas, peaks, durationMs ? (audioRef.current?.currentTime ?? 0) * 1000 / durationMs : 0));
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [peaks, durationMs]);

  /** Sends the tone at `ms` to the pedal when it changes (preview with "play the changes"). */
  const followTo = useCallback(
    (ms: number) => {
      if (!followPedal || !ampero?.canSend) return;
      const step = amperoStepAt([{ startMs: 0, ampero: { ...tone, marks } }], 0, ms);
      if (!step || step.key === stepKeyRef.current) return;
      stepKeyRef.current = step.key;
      // The patch is skipped when the pedal is already on it.
      ampero.apply(step);
    },
    [followPedal, ampero, tone, marks],
  );

  // The playhead, once a frame while playing.
  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    const tick = () => {
      const ms = (audioRef.current?.currentTime ?? 0) * 1000;
      setPositionMs(ms);
      followTo(ms);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing, followTo]);

  function toggle() {
    const audio = audioRef.current;
    if (!audio) return;
    if (audio.paused) {
      stepKeyRef.current = null;
      void audio.play();
    } else {
      audio.pause();
    }
  }

  function seek(ms: number) {
    const audio = audioRef.current;
    const clamped = Math.min(Math.max(ms, 0), durationMs);
    if (audio) audio.currentTime = clamped / 1000;
    setPositionMs(clamped);
    stepKeyRef.current = null;
  }

  function msAt(clientX: number): number {
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect || !durationMs) return 0;
    return Math.round(Math.min(Math.max((clientX - rect.left) / rect.width, 0), 1) * durationMs);
  }

  function addFlag(ms: number) {
    const atMs = Math.round(ms);
    if (marks.some((m) => m.atMs === atMs)) return;
    // A new flag switches to the scene after the one playing there.
    const before = toneAt({ ...tone, marks }, atMs - 1).scene ?? 0;
    const next = [...marks, { atMs, scene: (before + 1) % SCENE_COUNT }].sort((a, b) => a.atMs - b.atMs);
    onMarksChange(next);
    setSelected(next.findIndex((m) => m.atMs === atMs));
  }

  function startDrag(e: ReactPointerEvent<HTMLDivElement>, index: number) {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    const startX = e.clientX;
    let moved = false;
    const onMove = (ev: PointerEvent) => {
      if (!moved && Math.abs(ev.clientX - startX) < DRAG_PX) return;
      moved = true;
      setDrag({ index, atMs: msAt(ev.clientX) });
    };
    const onUp = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      setDrag(null);
      if (!moved) {
        setSelected(index);
        return;
      }
      const atMs = msAt(ev.clientX);
      if (marks.some((m, i) => i !== index && m.atMs === atMs)) return;
      const next = marks.map((m, i) => (i === index ? { ...m, atMs } : m)).sort((a, b) => a.atMs - b.atMs);
      onMarksChange(next);
      setSelected(next.findIndex((m) => m.atMs === atMs));
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  }

  if (state !== 'ready') {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => void load()} disabled={state === 'loading'} className={SMALL_GHOST}>
          {state === 'loading' ? <LoaderCircle size={14} className="animate-spin" /> : <AudioWaveform size={14} />}
          {state === 'loading' ? 'Reading the song…' : 'Show the waveform'}
        </button>
        {error && <span className="text-[11px] text-red-400">{error}</span>}
      </div>
    );
  }

  const selectedMark = selected !== null ? marks[selected] : undefined;
  const names = ampero?.patchNames ?? null;

  function editSelected(next: AmperoChange) {
    onMarksChange(marks.map((m, i) => (i === selected ? next : m)));
  }
  const pct = (ms: number) => `${durationMs ? (ms / durationMs) * 100 : 0}%`;

  return (
    <div className="flex flex-col gap-2">
      <div
        ref={trackRef}
        role="slider"
        tabIndex={0}
        aria-label={`Position in ${label}`}
        aria-valuemin={0}
        aria-valuemax={Math.round(durationMs / 1000)}
        aria-valuenow={Math.round(positionMs / 1000)}
        aria-valuetext={formatCueTime(positionMs)}
        title="Click to move the playhead. Double-click to add a scene flag there"
        onClick={(e) => seek(msAt(e.clientX))}
        onDoubleClick={(e) => addFlag(msAt(e.clientX))}
        onKeyDown={(e) => {
          if (e.key === ' ') {
            e.preventDefault();
            toggle();
          } else if (e.key === 'ArrowLeft') seek(positionMs - 5000);
          else if (e.key === 'ArrowRight') seek(positionMs + 5000);
          else if (e.key === 'f' || e.key === 'F') addFlag(positionMs);
        }}
        className="relative cursor-pointer overflow-hidden rounded-md border border-[#2a2a2a] bg-[#0b0b0b] pt-4 outline-none focus:border-white/30"
      >
        <canvas ref={canvasRef} className="block h-20 w-full" />
        <div
          className="pointer-events-none absolute top-0 bottom-0 left-[var(--x)] w-px bg-white"
          style={{ '--x': pct(positionMs) } as CSSProperties}
        />
        {marks.map((m, i) => {
          const atMs = drag?.index === i ? drag.atMs : m.atMs;
          const on = selected === i;
          const patchFlag = m.patch !== undefined;
          let flagClass = patchFlag ? FLAG_PATCH : FLAG_SCENE;
          let labelClass = patchFlag ? FLAG_LABEL_PATCH : FLAG_LABEL_SCENE;
          if (on) {
            flagClass = FLAG_ON;
            labelClass = FLAG_LABEL_ON;
          }
          return (
            <div
              key={`${m.atMs}-${i}`}
              onPointerDown={(e) => startDrag(e, i)}
              onClick={(e) => e.stopPropagation()}
              onDoubleClick={(e) => e.stopPropagation()}
              title={`${flagTitle(m, names)} at ${formatCueTime(atMs)}. Drag to move, click to edit`}
              className={flagClass}
              style={{ '--x': pct(atMs) } as CSSProperties}
            >
              <span className={labelClass}>
                <FlagTriangleRight size={10} />
                {describeChange(m)}
              </span>
            </div>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#888]">
        <button type="button" onClick={toggle} className={SMALL_GHOST} aria-label={playing ? `Pause ${label}` : `Play ${label}`}>
          {playing ? <Pause size={14} /> : <Play size={14} />}
          {playing ? 'Pause' : 'Play'}
        </button>
        <span className="font-mono text-[#aaa]">
          {formatCueTime(positionMs)} / {formatCueTime(durationMs)}
        </span>
        <button type="button" onClick={() => addFlag(positionMs)} className={SMALL_GHOST} title="Add a flag at the playhead (F)">
          <FlagTriangleRight size={14} />
          Flag here
        </button>
        <label
          className="flex cursor-pointer items-center gap-1.5"
          title={ampero?.canSend ? 'While this plays, send its scene changes to the Ampero' : 'Connect the Ampero first'}
        >
          <input
            type="checkbox"
            checked={followPedal}
            disabled={!ampero?.canSend}
            onChange={(e) => {
              setFollowPedal(e.target.checked);
              stepKeyRef.current = null;
            }}
            className="cursor-pointer accent-sky-400 disabled:cursor-default"
          />
          Play the changes on the Ampero
        </label>
      </div>

      {selectedMark && selected !== null && (
        <div className="flex flex-wrap items-center gap-2 rounded-md border border-amber-300/30 bg-amber-300/5 px-2 py-1.5 text-[11px] text-[#aaa]">
          <span className="font-mono text-amber-200">Flag at {formatCueTime(selectedMark.atMs)}</span>
          <PatchSelect
            value={selectedMark.patch}
            onChange={(patch) => editSelected(keepChangeValid({ ...selectedMark, patch }, selectedMark.scene ?? 0))}
            names={names}
            keepLabel="Same patch"
            label="Patch for this flag"
            className="w-48"
          />
          <SceneChips
            value={selectedMark.scene}
            keepLabel={selectedMark.patch !== undefined ? 'Patch default' : undefined}
            keepTitle="The scene the new patch opens with"
            label="Scene for this flag"
            onChange={(scene) => editSelected({ ...selectedMark, scene })}
          />
          <button
            type="button"
            onClick={() => {
              seek(selectedMark.atMs - 2000);
              void audioRef.current?.play();
            }}
            className={SMALL_GHOST}
            title="Play from 2 s before this flag"
          >
            <Play size={14} />
            Hear it
          </button>
          <button
            type="button"
            onClick={() => {
              onMarksChange(marks.filter((_, i) => i !== selected));
              setSelected(null);
            }}
            className={`${SMALL_BUTTON} border-red-500/40 text-red-400 enabled:hover:bg-red-500/10`}
          >
            <Trash2 size={14} />
            Delete
          </button>
        </div>
      )}

      <p className="m-0 text-[11px] text-[#666]">
        Click to move the playhead, double-click (or F) to add a flag, drag a flag to move it. Blue flags change the
        scene, purple ones the patch. Plays through this browser:
        if OBS captures Chrome&apos;s audio, the stream hears it too.
      </p>

      {url && (
        <audio
          ref={audioRef}
          src={url}
          preload="auto"
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onEnded={() => setPlaying(false)}
          onSeeked={() => setPositionMs((audioRef.current?.currentTime ?? 0) * 1000)}
          className="hidden"
        />
      )}
    </div>
  );
}
