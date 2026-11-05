import { useEffect, useState } from 'react';

/** How long an armed action waits for its confirming click. */
const CONFIRM_MS = 3_000;

/**
 * Two-click confirmation for actions the audience would notice: the first click arms
 * the action (keyed so only one is armed at a time), a second click within
 * `CONFIRM_MS` runs it.
 */
export function useConfirm() {
  const [armed, setArmed] = useState<string | null>(null);
  useEffect(() => {
    if (!armed) return;
    const id = setTimeout(() => setArmed(null), CONFIRM_MS);
    return () => clearTimeout(id);
  }, [armed]);
  function confirm(key: string, run: () => void) {
    if (armed === key) {
      setArmed(null);
      run();
    } else {
      setArmed(key);
    }
  }
  return { armed, confirm };
}

