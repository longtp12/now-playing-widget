import { Guitar } from 'lucide-react';
import { amperoStepAt, patchLabel, type AmperoStep } from '../lib/ampero';
import { formatCueTime } from '../lib/cueSheet';
import type { Cue } from '../types/cue';

const LABEL = 'shrink-0 text-[length:clamp(11px,0.8cqw,14px)] font-semibold tracking-wider text-[#666] uppercase';
const NOW_TEXT = 'min-w-0 truncate text-[length:clamp(18px,1.8cqw,34px)] font-semibold';
const NEXT_TEXT = 'min-w-0 truncate text-[length:clamp(15px,1.3cqw,24px)] text-[#aaa]';

/** "A5-2 Lead · Scene 2", or "Scene 3" when the patch stays. */
function describeStep(step: Pick<AmperoStep, 'patch' | 'scene'>, names: ReadonlyArray<string> | null): string {
  const parts: string[] = [];
  if (step.patch !== undefined) {
    const name = names?.[step.patch];
    parts.push(name ? `${patchLabel(step.patch)} ${name}` : patchLabel(step.patch));
  }
  if (step.scene !== undefined) parts.push(`Scene ${step.scene + 1}`);
  else if (step.patch !== undefined) parts.push('its own scene');
  return parts.join(' · ');
}

/** The next tone change after `cursorMs`: a flag in this song, or the next song with a tone. */
function nextChange(cues: Cue[], index: number, cursorMs: number): { atMs: number; step: AmperoStep; song: number } | null {
  const cue = cues[index];
  if (cue?.ampero?.marks) {
    const into = cursorMs - cue.startMs;
    const mark = cue.ampero.marks.find((m) => m.atMs > into);
    if (mark) {
      const atMs = cue.startMs + mark.atMs;
      const step = amperoStepAt(cues, index, atMs);
      if (step) return { atMs, step, song: index };
    }
  }
  for (let j = index + 1; j < cues.length; j++) {
    const step = amperoStepAt(cues, j, cues[j].startMs);
    if (step) return { atMs: cues[j].startMs, step, song: j };
  }
  return null;
}

/**
 * The stage view's Ampero line: the tone the pedal should be on now and the next change, with
 * a countdown. Display only: the control panel's tab does the switching. Hidden when no song
 * in the show has a tone.
 */
export function CueAmperoTone({
  cues,
  currentIndex,
  cursorMs,
  names,
}: {
  readonly cues: Cue[];
  /** The cue playing, or -1. */
  readonly currentIndex: number;
  readonly cursorMs: number | null;
  readonly names: ReadonlyArray<string> | null;
}) {
  if (!cues.some((c) => c.ampero)) return null;
  const now = currentIndex >= 0 && cursorMs !== null ? amperoStepAt(cues, currentIndex, cursorMs) : null;
  const next = nextChange(cues, currentIndex, cursorMs ?? 0);
  const inMs = next && cursorMs !== null && currentIndex >= 0 ? next.atMs - cursorMs : null;

  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-[clamp(16px,2cqw,40px)] gap-y-2 rounded-xl border border-[#2a2a2a] bg-[#161616] px-[clamp(12px,1.4cqw,24px)] py-[clamp(8px,1.2vh,16px)]">
      <div className="flex min-w-0 items-center gap-3">
        <Guitar className="size-[clamp(18px,1.6cqw,28px)] shrink-0 text-violet-300" aria-hidden="true" />
        <span className={LABEL}>Tone</span>
        {now ? (
          <span className={`${NOW_TEXT} text-white`}>{describeStep(now, names)}</span>
        ) : (
          <span className={`${NOW_TEXT} text-[#666]`}>{currentIndex >= 0 ? 'No tone for this song' : 'Not started'}</span>
        )}
      </div>
      {next && (
        <div className="flex min-w-0 items-center gap-3">
          <span className={LABEL}>{next.song === currentIndex ? 'Next change' : 'Next song'}</span>
          <span className={NEXT_TEXT}>
            {describeStep(
              // Within the song, a scene-only change doesn't repeat the patch.
              next.song === currentIndex && now && next.step.patch === now.patch ? { scene: next.step.scene } : next.step,
              names,
            )}
          </span>
          {inMs !== null && inMs >= 0 && (
            <span className="shrink-0 font-mono text-[length:clamp(15px,1.3cqw,24px)] text-amber-300 tabular-nums">
              in {formatCueTime(inMs)}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
