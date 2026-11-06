import { useEffect, useRef, useState, type ReactNode } from 'react';
import { RotateCcw } from 'lucide-react';
import { DEFAULT_SUBTITLE_STYLE, SUBTITLE_STYLE_RANGES } from '../lib/subtitles';
import { SubtitleCanvas } from './SubtitleCanvas';
import { GHOST_BUTTON } from './cuePanelUi';
import type { SubtitleEvent, SubtitleLook, SubtitlePosition, SubtitleStyle } from '../types/subtitles';

/** The browser source size the overlay URLs are meant for; the preview is this, scaled down. */
const SOURCE_WIDTH = 1920;
const SOURCE_HEIGHT = 1080;

const SAMPLE_EVENTS: SubtitleEvent[] = [
  {
    startMs: 0,
    endMs: 1,
    text: 'This is a longer subtitle line that wraps once it reaches the maximum width',
    style: '',
    top: false,
  },
  { startMs: 0, endMs: 2, text: 'And a second line on screen', style: '', top: false },
];

const SEGMENT_BASE = 'cursor-pointer px-2.5 py-1 text-xs font-semibold disabled:cursor-default disabled:opacity-40';
const SEGMENT_ON = `${SEGMENT_BASE} bg-white/10 text-white`;
const SEGMENT_OFF = `${SEGMENT_BASE} bg-transparent text-[#888] enabled:hover:text-white`;

function Segmented<T extends string>({
  value,
  options,
  disabled,
  onChange,
}: {
  readonly value: T;
  readonly options: readonly { value: T; label: string }[];
  readonly disabled?: boolean;
  readonly onChange: (value: T) => void;
}) {
  return (
    <div className="flex overflow-hidden rounded-md border border-[#2a2a2a]">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          disabled={disabled}
          onClick={() => onChange(o.value)}
          className={o.value === value ? SEGMENT_ON : SEGMENT_OFF}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

function Field({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <label className="flex items-center gap-2 text-xs text-[#888]">
      <span className="w-[92px] shrink-0">{label}</span>
      {children}
    </label>
  );
}

type NumericKey = keyof typeof SUBTITLE_STYLE_RANGES;

const SLIDERS: { key: NumericKey; label: string; format: (n: number) => string; look?: SubtitleLook }[] = [
  { key: 'sizePx', label: 'Text size', format: (n) => `${n} px` },
  { key: 'fontWeight', label: 'Weight', format: (n) => String(n) },
  { key: 'maxWidthPct', label: 'Max width', format: (n) => `${n}%` },
  { key: 'marginPct', label: 'Edge margin', format: (n) => `${n}%` },
  { key: 'lineHeight', label: 'Line height', format: (n) => n.toFixed(2) },
  { key: 'lineGapEm', label: 'Line gap', format: (n) => `${n.toFixed(2)} em` },
  { key: 'letterSpacingEm', label: 'Letter spacing', format: (n) => `${n.toFixed(2)} em` },
  { key: 'outlineWidth', label: 'Outline', format: (n) => n.toFixed(2), look: 'outline' },
  { key: 'boxOpacity', label: 'Box opacity', format: (n) => `${Math.round(n * 100)}%`, look: 'box' },
];

const POSITIONS: { value: SubtitlePosition; label: string }[] = [
  { value: 'bottom', label: 'Bottom' },
  { value: 'top', label: 'Top' },
];
const LOOKS: { value: SubtitleLook; label: string }[] = [
  { value: 'outline', label: 'Outline' },
  { value: 'box', label: 'Box' },
];

/** The overlay at browser-source size, scaled to the width it's given. */
function StylePreview({ events, style }: { readonly events: SubtitleEvent[]; readonly style: SubtitleStyle }) {
  const ref = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setScale(entry.contentRect.width / SOURCE_WIDTH));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return (
    <div
      ref={ref}
      className="relative aspect-video w-full overflow-hidden rounded-md border border-[#2a2a2a] bg-[linear-gradient(135deg,#46566a,#1c1c1c_55%,#6a5640)]"
    >
      <div
        className="absolute top-0 left-0 origin-top-left"
        style={{ width: SOURCE_WIDTH, height: SOURCE_HEIGHT, transform: `scale(${scale})` }}
      >
        <SubtitleCanvas events={events} style={style} />
      </div>
    </div>
  );
}

/**
 * Look of every `/cue/subtitles` overlay: size, width, spacing, colors. Changes show in the
 * preview at once; the caller saves them to OBS.
 */
export function CueSubtitleStyleEditor({
  style,
  liveEvents,
  disabled,
  onChange,
}: {
  readonly style: SubtitleStyle;
  /** The lines on screen right now, previewed instead of the sample text when there are any. */
  readonly liveEvents: SubtitleEvent[];
  readonly disabled?: boolean;
  readonly onChange: (style: SubtitleStyle) => void;
}) {
  const set = <K extends keyof SubtitleStyle>(key: K, value: SubtitleStyle[K]) => onChange({ ...style, [key]: value });
  const isDefault = (Object.keys(DEFAULT_SUBTITLE_STYLE) as (keyof SubtitleStyle)[]).every(
    (k) => style[k] === DEFAULT_SUBTITLE_STYLE[k],
  );

  return (
    <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
      <div className="flex flex-col gap-2">
        <Field label="Position">
          <Segmented value={style.position} options={POSITIONS} disabled={disabled} onChange={(v) => set('position', v)} />
        </Field>
        <Field label="Look">
          <Segmented value={style.look} options={LOOKS} disabled={disabled} onChange={(v) => set('look', v)} />
        </Field>
        <Field label="Color">
          <input
            type="color"
            value={style.color}
            disabled={disabled}
            onChange={(e) => set('color', e.target.value)}
            className="h-7 w-10 cursor-pointer rounded border border-[#2a2a2a] bg-[#111] p-0.5 disabled:cursor-default disabled:opacity-40"
          />
          <span className="font-mono text-[#aaa]">{style.color}</span>
        </Field>
        {SLIDERS.filter((s) => !s.look || s.look === style.look).map(({ key, label, format }) => {
          const range = SUBTITLE_STYLE_RANGES[key];
          return (
            <Field key={key} label={label}>
              <input
                type="range"
                min={range.min}
                max={range.max}
                step={range.step}
                value={style[key]}
                disabled={disabled}
                onChange={(e) => set(key, Number(e.target.value))}
                className="min-w-0 flex-1 cursor-pointer accent-white disabled:cursor-default disabled:opacity-40"
              />
              <span className="w-[64px] shrink-0 text-right font-mono text-[#ddd] tabular-nums">{format(style[key])}</span>
            </Field>
          );
        })}
        <div className="mt-1">
          <button
            type="button"
            disabled={disabled || isDefault}
            onClick={() => onChange(DEFAULT_SUBTITLE_STYLE)}
            className={GHOST_BUTTON}
          >
            <RotateCcw size={14} />
            Reset style
          </button>
        </div>
      </div>
      <div>
        <StylePreview events={liveEvents.length ? liveEvents : SAMPLE_EVENTS} style={style} />
        <p className="m-0 mt-1.5 text-xs text-[#666]">
          {liveEvents.length ? 'Showing the line on screen now.' : 'Sample text; the line on screen shows here while the video plays.'}{' '}
          Applies to every overlay; <code>&amp;pos=</code>, <code>&amp;size=</code> and <code>&amp;box=</code> in a URL override it for that overlay.
        </p>
      </div>
    </div>
  );
}
