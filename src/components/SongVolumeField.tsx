import { useState } from 'react';
import { SlidersHorizontal, Volume2, X } from 'lucide-react';
import { toSongVolume } from '../lib/cueSheet';

const OPT_IN_BUTTON =
  'flex cursor-pointer items-center gap-1.5 rounded-md border border-transparent bg-transparent px-1.5 py-0.5 text-[11px] text-[#666] enabled:hover:text-white disabled:cursor-default disabled:opacity-40';

/**
 * A playlist song's own fader (`Cue.volume`). Off by default: the song follows the master
 * volume and only an "Own volume" button shows. Turned on, it's a 0–100 % fader like the
 * master's that replaces it for this song. The fader shows its value while it moves and
 * saves when it's let go, so a drag is one save, not dozens.
 */
export function SongVolumeField({
  value,
  onChange,
  label,
  masterVolume = 1,
  disabled = false,
}: {
  /** The song's own fader, 0–1, or undefined when it follows the master. */
  readonly value: number | undefined;
  readonly onChange: (volume: number | undefined) => void;
  /** Names the song, for screen readers. */
  readonly label: string;
  /** Where the fader starts when it's turned on, so the song doesn't jump. */
  readonly masterVolume?: number;
  readonly disabled?: boolean;
}) {
  const [moving, setMoving] = useState<number | null>(null);

  if (value === undefined) {
    return (
      <button
        type="button"
        disabled={disabled}
        onClick={() => onChange(toSongVolume(masterVolume) ?? 1)}
        aria-label={`Give ${label} its own volume`}
        title="Follows the master volume. Click to give this song its own fader instead"
        className={OPT_IN_BUTTON}
      >
        <SlidersHorizontal size={14} />
        Own volume
      </button>
    );
  }

  const shown = moving ?? value;

  function commit() {
    if (moving === null) return;
    setMoving(null);
    const next = toSongVolume(moving);
    if (next !== undefined && next !== value) onChange(next);
  }

  return (
    <div
      className="flex items-center gap-2 text-xs text-[#aaa]"
      title="This song's own volume: the master volume doesn't change it"
    >
      <Volume2 size={14} className="shrink-0" aria-hidden="true" />
      <input
        type="range"
        min={0}
        max={1}
        step={0.01}
        value={shown}
        disabled={disabled}
        onChange={(e) => setMoving(Number(e.target.value))}
        onPointerUp={commit}
        onKeyUp={commit}
        onBlur={commit}
        aria-label={`Volume of ${label}`}
        className="w-32 cursor-pointer accent-green-500 disabled:cursor-default disabled:opacity-40"
      />
      <span className="w-9 font-mono text-[#888]">{Math.round(shown * 100)}%</span>
      <button
        type="button"
        disabled={disabled}
        onClick={() => {
          setMoving(null);
          onChange(undefined);
        }}
        aria-label={`Remove the own volume of ${label}: follow the master volume`}
        title="Remove this fader: follow the master volume again"
        className="flex size-6 cursor-pointer items-center justify-center rounded-md border border-transparent bg-transparent text-[#888] enabled:hover:text-white disabled:cursor-default disabled:opacity-40"
      >
        <X size={14} />
      </button>
    </div>
  );
}
