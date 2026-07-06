import { useState, useEffect, useRef } from 'react';

/**
 * Detects whether text in a container element overflows its width,
 * which signals that a marquee scroll animation should be applied.
 *
 * Attaches a ResizeObserver so the check re-runs if the container resizes.
 * The container must have `overflow: hidden` and `white-space: nowrap`
 * for scrollWidth > clientWidth to be meaningful.
 *
 * @param text Re-runs the check whenever the text content changes.
 */
export function useMarqueeOverflow(text: string) {
  const ref = useRef<HTMLDivElement>(null);
  const [shouldMarquee, setShouldMarquee] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    const check = () => {
      setShouldMarquee(el.scrollWidth > el.clientWidth);
    };

    check();

    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, [text]);

  return { ref, shouldMarquee };
}
