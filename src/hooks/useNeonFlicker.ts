import { useEffect, type RefObject } from 'react';

/**
 * Timing of the neon tube (?style=neon). Every [min, max] range is picked from at random.
 * A healthy tube looks steady, so the glow only drifts; the blinks mimic a loose connection.
 */
const NEON = {
  /** Time to drift from bright to dim, or back (ms). */
  driftMs: [1800, 4500],
  /** Glow level at the bright and dim end of each drift (0 = dimmest, 1 = brightest). */
  brightLevel: [0.7, 1],
  dimLevel: [0, 0.4],
  /** Gap between blinks (ms): never under the min, about the average overall, capped at the max. */
  blinkGapMs: { min: 5000, average: 14000, max: 40000 },
  /** One blink is 1–3 quick cuts. Keep the max at 3: faster flashing can trigger seizures. */
  cutChances: [0.6, 0.28, 0.12],
  /** How long the tube is out in a cut, and lit again before the next one (ms). */
  cutOffMs: [35, 100],
  cutOnMs: [60, 200],
  /** Opacity left during a cut. */
  cutOpacity: [0.08, 0.35],
} as const;

type Range = readonly [number, number];

const between = ([min, max]: Range) => min + Math.random() * (max - min);

/** Random gap with a long tail, so blinks sometimes cluster and sometimes stay away. */
function nextBlinkGap(): number {
  const { min, average, max } = NEON.blinkGapMs;
  return Math.min(max, min - Math.log(1 - Math.random()) * (average - min));
}

function cutCount(): number {
  let roll = Math.random();
  const index = NEON.cutChances.findIndex((chance) => (roll -= chance) < 0);
  return index === -1 ? 1 : index + 1;
}

const haloFrame = (level: number): Keyframe => ({
  opacity: 0.4 + 0.4 * level,
  strokeWidth: `${4 + 8 * level}px`,
});
const coreFrame = (level: number): Keyframe => ({ opacity: 0.68 + 0.32 * level });

interface NeonFlickerRefs {
  /** Whole tube: blinks. */
  tube: RefObject<SVGGElement | null>;
  /** Soft glow around the tube: swells and fades. */
  halo: RefObject<SVGGElement | null>;
  /** The bright tube itself: dims slightly with the halo. */
  core: RefObject<SVGGElement | null>;
}

/** Runs the uneven glow and random blinks while `active`. Does nothing under Reduce Motion. */
export function useNeonFlicker({ tube, halo, core }: NeonFlickerRefs, active: boolean) {
  useEffect(() => {
    const tubeEl = tube.current;
    const haloEl = halo.current;
    const coreEl = core.current;
    if (!active || !tubeEl || !haloEl || !coreEl) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    let drifts: Animation[] = [];
    let blink: Animation | null = null;
    let blinkTimer = 0;

    function drift(from: number, toDim: boolean) {
      const to = between(toDim ? NEON.dimLevel : NEON.brightLevel);
      const timing: KeyframeAnimationOptions = {
        duration: between(NEON.driftMs),
        easing: 'ease-in-out',
        fill: 'forwards',
      };
      const previous = drifts;
      drifts = [
        haloEl!.animate([haloFrame(from), haloFrame(to)], timing),
        coreEl!.animate([coreFrame(from), coreFrame(to)], timing),
      ];
      previous.forEach((animation) => animation.cancel());
      drifts[0].onfinish = () => drift(to, !toDim);
    }

    function scheduleBlink() {
      blinkTimer = window.setTimeout(() => {
        // Gas stops glowing the moment the current does, so each cut is a hard step, not a fade.
        const steps: { opacity: number; ms: number }[] = [];
        for (let i = cutCount(); i > 0; i--) {
          steps.push({ opacity: between(NEON.cutOpacity), ms: between(NEON.cutOffMs) });
          if (i > 1) steps.push({ opacity: 1, ms: between(NEON.cutOnMs) });
        }
        const duration = steps.reduce((sum, step) => sum + step.ms, 0);
        let elapsed = 0;
        const frames: Keyframe[] = steps.map(({ opacity, ms }) => {
          const frame = { opacity, offset: elapsed / duration, easing: 'steps(1, end)' };
          elapsed += ms;
          return frame;
        });
        blink = tubeEl!.animate([...frames, { opacity: 1, offset: 1 }], { duration });
        scheduleBlink();
      }, nextBlinkGap());
    }

    drift(1, true);
    scheduleBlink();

    return () => {
      window.clearTimeout(blinkTimer);
      blink?.cancel();
      drifts.forEach((animation) => animation.cancel());
    };
  }, [tube, halo, core, active]);
}
