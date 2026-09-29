import React, { useRef, useState, useLayoutEffect } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { MoreVertical } from 'lucide-react';

/**
 * Tap-triggered overflow menu for secondary row actions on narrow screens.
 * Unlike Tooltip (hover/focus only — no-op on touch), this opens on click/tap
 * and closes on outside pointerdown or Escape.
 */
export function RowOverflowMenu({ children }: { readonly children: React.ReactNode }) {
  const btnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);

  useLayoutEffect(() => {
    if (!open) return;
    function handlePointerDown(e: PointerEvent) {
      const target = e.target as Node;
      if (menuRef.current?.contains(target) || btnRef.current?.contains(target)) return;
      setOpen(false);
    }
    function handleKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpen(false);
    }
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKey);
    };
  }, [open]);

  function toggle() {
    if (!open) {
      const r = btnRef.current?.getBoundingClientRect();
      if (r) setPos({ x: r.right, y: r.bottom + 6 });
    }
    setOpen((v) => !v);
  }

  return (
    <>
      <button
        ref={btnRef}
        onClick={toggle}
        aria-label="More actions"
        aria-haspopup="menu"
        aria-expanded={open}
        className="inline-flex size-10 shrink-0 items-center justify-center rounded-md border border-white/10 text-[#888] active:bg-white/5"
      >
        <MoreVertical size={16} />
      </button>
      {createPortal(
        <AnimatePresence>
          {open && pos && (
            <motion.div
              ref={menuRef}
              role="menu"
              initial={{ opacity: 0, y: -4, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -2, scale: 0.98 }}
              transition={{ duration: 0.12 }}
              style={{ position: 'fixed', left: pos.x, top: pos.y, translateX: '-100%' }}
              className="z-[1000] flex min-w-[190px] flex-col gap-0.5 rounded-lg border border-white/10 bg-[#18181b] p-1.5 shadow-xl"
              onClick={() => setOpen(false)}
            >
              {children}
            </motion.div>
          )}
        </AnimatePresence>,
        document.body,
      )}
    </>
  );
}

export function RowMenuItem({
  icon,
  label,
  onClick,
  disabled,
  active,
}: {
  readonly icon: React.ReactNode;
  readonly label: string;
  readonly onClick: () => void;
  readonly disabled?: boolean;
  readonly active?: boolean;
}) {
  return (
    <button
      role="menuitem"
      onClick={onClick}
      disabled={disabled}
      className={`flex min-h-[40px] items-center gap-3 rounded-md px-2.5 text-left text-[13px] ${
        disabled ? 'cursor-default text-[#444]' : active ? 'text-[#eab308] active:bg-white/5' : 'text-[#ccc] active:bg-white/5'
      }`}
    >
      <span className="flex shrink-0 items-center justify-center">{icon}</span>
      {label}
    </button>
  );
}
