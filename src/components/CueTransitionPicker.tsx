import { ArrowRightFromLine } from 'lucide-react';
import { DEFAULT_TRANSITION, toCueTransition } from '../lib/cueSheet';
import type { CueTransition, CueTransitionType } from '../types/cue';
import { FIELD, FIELD_BASE } from './cuePanelUi';

const TYPE_LABELS: Record<CueTransitionType, string> = {
  crossfade: 'Crossfade',
  cold: 'Cold start',
  gap: 'Gap',
  hold: 'Hold (break)',
};

const TYPE_TIPS: Record<CueTransitionType, string> = {
  crossfade: 'Blend into the next song over these seconds',
  cold: 'Start the next song the moment this one ends',
  gap: 'Wait these seconds of silence, then start the next song',
  hold: 'Stop after this song and wait for Play (a mid-set break)',
};

/** Length a type starts with when picked, unless it keeps the current one. */
const DEFAULT_MS: Record<CueTransitionType, number> = {
  crossfade: DEFAULT_TRANSITION.ms,
  cold: 0,
  gap: 5_000,
  hold: 0,
};

function changeType(current: CueTransition, type: CueTransitionType): CueTransition {
  const timed = (t: CueTransitionType) => t === 'crossfade' || t === 'gap';
  const ms = timed(type) && timed(current.type) && current.ms > 0 ? current.ms : DEFAULT_MS[type];
  return toCueTransition({ type, ms }) ?? DEFAULT_TRANSITION;
}

/**
 * "Into next": how a playlist song leads into the one after it. The seconds field is
 * there for crossfades and gaps, and commits when it loses focus or on Enter.
 */
export function CueTransitionPicker({
  value,
  onChange,
  label,
  disabled = false,
  crossfadeAvailable,
}: {
  readonly value: CueTransition;
  readonly onChange: (next: CueTransition) => void;
  /** Names the song, for screen readers. */
  readonly label: string;
  readonly disabled?: boolean;
  /** False without deck B: a crossfade then plays as a cold start. */
  readonly crossfadeAvailable: boolean;
}) {
  const timed = value.type === 'crossfade' || value.type === 'gap';
  const fallsBack = value.type === 'crossfade' && !crossfadeAvailable;

  function commitSeconds(text: string) {
    const seconds = Number(text);
    if (!Number.isFinite(seconds)) return;
    const next = toCueTransition({ type: value.type, ms: Math.round(seconds * 1000) });
    if (next && next.ms !== value.ms) onChange(next);
  }

  return (
    <div className="flex items-center gap-1.5" title={fallsBack ? 'Plays as a cold start until you pick a second Media Source as Deck B, under the show source picker at the top' : TYPE_TIPS[value.type]}>
      <ArrowRightFromLine size={14} className="shrink-0 text-[#666]" aria-hidden="true" />
      <select
        value={value.type}
        disabled={disabled}
        onChange={(e) => onChange(changeType(value, e.target.value as CueTransitionType))}
        aria-label={`Into the next song, after ${label}`}
        className={`${FIELD} w-[124px] py-1 text-xs`}
      >
        {(Object.keys(TYPE_LABELS) as CueTransitionType[]).map((type) => (
          <option key={type} value={type}>
            {TYPE_LABELS[type]}
          </option>
        ))}
      </select>
      {timed && (
        <label className="flex items-center gap-1 text-xs text-[#888]">
          <input
            // Remounts when the stored value changes, so the field shows it again.
            key={`${value.type}-${value.ms}`}
            type="number"
            min={0}
            step={0.5}
            defaultValue={value.ms / 1000}
            disabled={disabled}
            onBlur={(e) => commitSeconds(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commitSeconds(e.currentTarget.value);
            }}
            aria-label={`${TYPE_LABELS[value.type]} seconds, after ${label}`}
            className={`${FIELD_BASE} w-14 py-1 text-xs text-white`}
          />
          s
        </label>
      )}
      {fallsBack && <span className="text-[11px] text-amber-400">needs deck B (pick it at the top)</span>}
    </div>
  );
}
