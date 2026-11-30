import { useState } from 'react';
import { RotateCcw, Volume1 } from 'lucide-react';
import { MAX_GAIN_DB, MIN_GAIN_DB, toGainDb } from '../lib/cueSheet';

function formatDb(db: number): string {
  if (db === 0) return 'Master';
  return `${db > 0 ? '+' : '−'}${Math.abs(db).toFixed(1)} dB`;
}

/**
 * A playlist song's own level (`Cue.gainDb`): a trim on top of the player's master volume,
 * 0 dB (follow the master) by default. The slider shows the value while it moves and
 * commits when it's let go, so a drag is one save, not dozens.
 */
export function TrackGainField({
  valueDb,
  onChange,
  label,
  disabled = false,
}: {
  readonly valueDb: number | undefined;
  readonly onChange: (gainDb: number | undefined) => void;
  /** Names the song, for screen readers. */
  readonly label: string;
  readonly disabled?: boolean;
}) {
  const saved = valueDb ?? 0;
  const [moving, setMoving] = useState<number | null>(null);
  const shown = moving ?? saved;

  function commit() {
    if (moving === null) return;
    setMoving(null);
    const next = toGainDb(moving);
    if ((next ?? 0) !== saved) onChange(next);
  }

  return (
    <div
      className="flex items-center gap-1.5 text-xs text-[#888]"
      title="This song's level, on top of the master volume. Master: it plays at the master volume"
    >
      <Volume1 size={14} className="shrink-0 text-[#666]" aria-hidden="true" />
      <input
        type="range"
        min={MIN_GAIN_DB}
        max={MAX_GAIN_DB}
        step={0.5}
        value={shown}
        disabled={disabled}
        onChange={(e) => setMoving(Number(e.target.value))}
        onPointerUp={commit}
        onKeyUp={commit}
        onBlur={commit}
        aria-label={`Level of ${label}, in dB`}
        aria-valuetext={formatDb(shown)}
        className="w-24 cursor-pointer accent-green-500 disabled:cursor-default disabled:opacity-40"
      />
      <span className={`w-14 font-mono ${shown === 0 ? 'text-[#666]' : 'text-white'}`}>{formatDb(shown)}</span>
      {saved !== 0 && (
        <button
          type="button"
          disabled={disabled}
          onClick={() => {
            setMoving(null);
            onChange(undefined);
          }}
          aria-label={`Reset the level of ${label} to the master volume`}
          title="Back to the master volume"
          className="flex size-6 cursor-pointer items-center justify-center rounded-md border border-transparent bg-transparent text-[#888] enabled:hover:text-white disabled:cursor-default disabled:opacity-40"
        >
          <RotateCcw size={14} />
        </button>
      )}
    </div>
  );
}
