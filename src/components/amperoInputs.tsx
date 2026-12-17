import { PATCH_COUNT, SCENE_COUNT, patchLabel } from '../lib/ampero';

// Small pickers shared by the tone editor and the waveform's flags.

export const SMALL_FIELD =
  'box-border min-w-0 rounded-md border border-[#2a2a2a] bg-[#111] px-2 py-1 text-xs text-white outline-none focus:border-white/30';
const SCENE_CHIP = 'h-6 min-w-6 cursor-pointer rounded-md border px-1.5 text-[11px] font-semibold disabled:cursor-default disabled:opacity-40';
const SCENE_CHIP_ON = `${SCENE_CHIP} border-sky-400/60 bg-sky-400/15 text-sky-300`;
const SCENE_CHIP_OFF = `${SCENE_CHIP} border-[#2a2a2a] bg-transparent text-[#888] enabled:hover:text-white`;

const SCENES = Array.from({ length: SCENE_COUNT }, (_, i) => i);
const PATCHES = Array.from({ length: PATCH_COUNT }, (_, i) => i);

/** A patch dropdown (A1-1 … A60-5, with names once read); `keepLabel` is the empty choice. */
export function PatchSelect({
  value,
  onChange,
  names,
  keepLabel,
  label,
  disabled = false,
  className = '',
}: {
  readonly value: number | undefined;
  readonly onChange: (patch: number | undefined) => void;
  readonly names: ReadonlyArray<string> | null;
  readonly keepLabel: string;
  readonly label: string;
  readonly disabled?: boolean;
  readonly className?: string;
}) {
  return (
    <select
      value={value ?? ''}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value === '' ? undefined : Number(e.target.value))}
      aria-label={label}
      className={`${SMALL_FIELD} cursor-pointer ${className}`}
    >
      <option value="">{keepLabel}</option>
      {PATCHES.map((i) => (
        <option key={i} value={i}>
          {names?.[i] ? `${patchLabel(i)}  ${names[i]}` : patchLabel(i)}
        </option>
      ))}
    </select>
  );
}

/** Scene 1–5 buttons; with `keepLabel`, one more for "no scene". */
export function SceneChips({
  value,
  onChange,
  keepLabel,
  keepTitle,
  label,
  disabled = false,
}: {
  readonly value: number | undefined;
  readonly onChange: (scene: number | undefined) => void;
  readonly keepLabel?: string;
  readonly keepTitle?: string;
  readonly label: string;
  readonly disabled?: boolean;
}) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-1">
      {keepLabel && (
        <button
          type="button"
          disabled={disabled}
          aria-pressed={value === undefined}
          onClick={() => onChange(undefined)}
          title={keepTitle}
          className={value === undefined ? SCENE_CHIP_ON : SCENE_CHIP_OFF}
        >
          {keepLabel}
        </button>
      )}
      {SCENES.map((s) => (
        <button
          key={s}
          type="button"
          disabled={disabled}
          aria-pressed={value === s}
          aria-label={`Scene ${s + 1}`}
          onClick={() => onChange(s)}
          className={value === s ? SCENE_CHIP_ON : SCENE_CHIP_OFF}
        >
          {s + 1}
        </button>
      ))}
    </div>
  );
}
