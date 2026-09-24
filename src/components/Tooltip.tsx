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
      style={{ display: 'inline-flex' }}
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
                position: 'fixed',
                left: pos.x + shift,
                top: pos.y - 8,
                translateX: '-50%',
                translateY: '-100%',
                zIndex: 1000,
                pointerEvents: 'none',
                background: 'rgba(24,24,27,0.96)',
                border: '1px solid rgba(255,255,255,0.12)',
                borderRadius: 6,
                boxShadow: '0 6px 20px rgba(0,0,0,0.45)',
                color: '#e5e5e5',
                fontSize: 11,
                fontWeight: 500,
                lineHeight: 1.3,
                padding: '5px 8px',
                whiteSpace: 'nowrap',
              }}
            >
              {label}
              <span
                style={{
                  position: 'absolute',
                  left: `calc(50% - ${shift}px)`,
                  bottom: -4,
                  width: 6,
                  height: 6,
                  background: 'rgba(24,24,27,0.96)',
                  borderRight: '1px solid rgba(255,255,255,0.12)',
                  borderBottom: '1px solid rgba(255,255,255,0.12)',
                  transform: 'translateX(-50%) rotate(45deg)',
                }}
              />
            </motion.div>
          )}
        </AnimatePresence>,
        document.body,
      )}
    </span>
  );
}
