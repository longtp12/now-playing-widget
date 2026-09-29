import React, { useRef, useState, useId, useLayoutEffect } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';

/**
 * Lightweight tooltip. Rendered in a portal with fixed positioning so it is never
 * clipped by list/row overflow. Shows on hover and keyboard focus.
 */
export function Tooltip({
  label,
  children,
}: {
  readonly label: string;
  readonly children: React.ReactElement<React.HTMLAttributes<HTMLElement>>;
}) {
  const wrapRef = useRef<HTMLSpanElement>(null);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const tipRef = useRef<HTMLDivElement>(null);
  // Horizontal nudge (px) that keeps the bubble inside the viewport.
  const [shift, setShift] = useState(0);
  const id = useId();

  useLayoutEffect(() => {
    if (!pos || !tipRef.current) return;
    const half = tipRef.current.offsetWidth / 2;
    const margin = 8;
    const min = half + margin;
    const max = window.innerWidth - half - margin;
    setShift(Math.min(Math.max(pos.x, min), max) - pos.x);
  }, [pos]);

  function show() {
    const r = wrapRef.current?.getBoundingClientRect();
    if (r) setPos({ x: r.left + r.width / 2, y: r.top });
  }
  const hide = () => setPos(null);

  return (
    <span
      ref={wrapRef}
      onMouseEnter={show}
      onMouseLeave={hide}
      onFocus={show}
      onBlur={hide}
      onPointerDown={hide}
      className="inline-flex"
    >
      {React.cloneElement(children, { 'aria-describedby': pos ? id : undefined })}
      {createPortal(
        <AnimatePresence>
          {pos && (
            <motion.div
              ref={tipRef}
              id={id}
              role="tooltip"
              initial={{ opacity: 0, y: 4, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 2, scale: 0.98 }}
              transition={{ duration: 0.12 }}
              style={{
                left: pos.x + shift,
                top: pos.y - 8,
                translateX: '-50%',
                translateY: '-100%',
              }}
              className="pointer-events-none fixed z-[1000] rounded-md border border-white/[0.12] bg-[#18181b]/[0.96] px-2 py-[5px] text-[11px] leading-[1.3] font-medium whitespace-nowrap text-[#e5e5e5] shadow-[0_6px_20px_rgba(0,0,0,0.45)]"
            >
              {label}
              <span
                style={{ left: `calc(50% - ${shift}px)` }}
                className="absolute -bottom-1 size-1.5 -translate-x-1/2 rotate-45 border-r border-b border-white/[0.12] bg-[#18181b]/[0.96]"
              />
            </motion.div>
          )}
        </AnimatePresence>,
        document.body,
      )}
    </span>
  );
}
