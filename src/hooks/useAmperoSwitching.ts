import { useEffect, useRef } from 'react';
import { amperoStepAt, nextAmperoStepMs } from '../lib/ampero';
import { currentCueIndex } from '../lib/cueSheet';
import { workerTimeout } from '../lib/workerTimer';
import type { AmperoTone } from '../types/ampero';
import type { Cue } from '../types/cue';
import type { Ampero } from './useAmpero';
import { mediaCursorNow, type MediaStatus } from './useObs';

/** Looks this far ahead, to make up for the MIDI and pedal latency. */
const LEAD_MS = 30;
/** Checks the timeline at least this often while playing (a seek moves it). */
const MAX_TICK_MS = 250;

/**
 * Cue mode: sends each song's patch and start scene as it starts, and its scene marks as
 * the show reaches them. Follows the show's timeline (`media`), so a seek or a jump sends
 * the tone of wherever the show lands, once. A step is sent when it's entered, so a scene
 * picked on the pedal by hand stays until the next step. Paused: nothing is sent.
 */
export function useAmperoCueSwitching({
  ampero,
  cues,
  media,
  enabled,
}: {
  ampero: Ampero;
  cues: ReadonlyArray<Cue>;
  media: MediaStatus | null;
  /** This panel switches (the streamer's, and for playlists the one playing the audio). */
  enabled: boolean;
}) {
  const lastKeyRef = useRef<string | null>(null);
  const { apply, canSwitch, auto } = ampero;
  const on = enabled && canSwitch && auto;

  useEffect(() => {
    if (!on || !media || media.state === 'stopped') {
      // Starting again sends the tone of wherever it starts.
      lastKeyRef.current = null;
      return;
    }
    if (media.state !== 'playing') return;
    let cancel = () => {};
    const tick = () => {
      const cursor = mediaCursorNow(media) + LEAD_MS;
      const index = currentCueIndex(cues as Cue[], cursor);
      const step = amperoStepAt(cues, index, cursor);
      const key = step?.key ?? `${index}:none`;
      if (key !== lastKeyRef.current) {
        lastKeyRef.current = key;
        if (step) apply(step);
      }
      const next = nextAmperoStepMs(cues, index, cursor);
      const wait = next === null ? MAX_TICK_MS : Math.min(Math.max(next - cursor, 5), MAX_TICK_MS);
      cancel = workerTimeout(tick, wait);
    };
    tick();
    return () => cancel();
  }, [on, media, cues, apply]);
}

/**
 * Up Next: sends the current song's patch and start scene when it becomes the current song
 * (or its tone is changed while it is).
 */
export function useAmperoSongSwitching({
  ampero,
  songId,
  tone,
}: {
  ampero: Ampero;
  songId: string | null;
  tone: AmperoTone | undefined;
}) {
  const lastKeyRef = useRef<string | null>(null);
  const { apply, canSwitch, auto } = ampero;
  const key = songId ? `${songId}:${tone?.patch ?? ''}:${tone?.scene ?? ''}` : null;

  useEffect(() => {
    if (!canSwitch || !auto) {
      lastKeyRef.current = null;
      return;
    }
    if (key === lastKeyRef.current) return;
    // The first song seen after connecting isn't sent: opening the page mid-song shouldn't change the tone.
    const first = lastKeyRef.current === null;
    lastKeyRef.current = key;
    if (first || !tone) return;
    apply({ patch: tone.patch, scene: tone.scene });
  }, [canSwitch, auto, key, tone, apply]);
}
