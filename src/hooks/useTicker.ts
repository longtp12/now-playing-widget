import { useEffect, useState } from 'react';

/** Ticks once per `ms` while `active`, to keep live time readouts moving. */
export function useTicker(active: boolean, ms: number) {
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => setTick((n) => n + 1), ms);
    return () => clearInterval(id);
  }, [active, ms]);
}
