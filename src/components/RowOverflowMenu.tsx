import React, { useRef, useState, useLayoutEffect } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { MoreVertical } from 'lucide-react';

interface PopoverTriggerProps {
  readonly ref: React.RefObject<HTMLButtonElement | null>;
  readonly onClick: () => void;
  readonly open: boolean;
}

/**
 * Tap-triggered popover menu. Unlike Tooltip (hover/focus only — no-op on touch), this opens
 * on click/tap and closes on outside pointerdown, Escape or picking an item. The caller supplies
 * the trigger button so the same popover serves the ⋮ overflow menu and pickers with a label.
 */
export function PopoverMenu({
  renderTrigger,
  align = 'right',
  matchTriggerWidth = false,
  children,
}: {
  readonly renderTrigger: (props: PopoverTriggerProps) => React.ReactNode;
  /** Which edge of the trigger the menu lines up with. */
  readonly align?: 'left' | 'right';
  /** Make the menu at least as wide as the trigger (for pickers). */
  readonly matchTriggerWidth?: boolean;
  readonly children: React.ReactNode;
}) {
  const btnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ x: number; y: number; width: number } | null>(null);

  /** Lines the menu up under the trigger, where the trigger is on screen right now. */
  function measure() {
    const r = btnRef.current?.getBoundingClientRect();
    if (r) setPos({ x: align === 'right' ? r.right : r.left, y: r.bottom + 6, width: r.width });
  }
  const measureRef = useRef(measure);
  useLayoutEffect(() => {
    measureRef.current = measure;
  });

  useLayoutEffect(() => {
    if (!open) return;
    // The menu is fixed-position, so it follows the trigger when the page (or any scrolling
    // container around the trigger) scrolls, and when the window resizes.
    function follow() {
      measureRef.current();
    }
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
    window.addEventListener('scroll', follow, { capture: true, passive: true });
    window.addEventListener('resize', follow);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKey);
      window.removeEventListener('scroll', follow, { capture: true });
      window.removeEventListener('resize', follow);
    };
  }, [open]);

  function toggle() {
    if (!open) measure();
    setOpen((v) => !v);
  }

  return (
    <>
      {renderTrigger({ ref: btnRef, onClick: toggle, open })}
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
              // Position and width are measured from the trigger at open time.
              style={{
                left: pos.x,
                top: pos.y,
                minWidth: matchTriggerWidth ? pos.width : undefined,
                translateX: align === 'right' ? '-100%' : undefined,
              }}
              className="fixed z-[1000] flex max-h-[60vh] min-w-[190px] flex-col gap-0.5 overflow-y-auto rounded-lg border border-white/10 bg-[#18181b] p-1.5 shadow-xl"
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

/** The ⋮ button that opens secondary row actions on narrow screens. */
export function RowOverflowMenu({ children }: { readonly children: React.ReactNode }) {
  return (
    <PopoverMenu
      renderTrigger={({ ref, onClick, open }) => (
        <button
          ref={ref}
          onClick={onClick}
          aria-label="More actions"
          aria-haspopup="menu"
          aria-expanded={open}
          className="inline-flex size-10 shrink-0 items-center justify-center rounded-md border border-white/10 text-[#888] active:bg-white/5"
        >
          <MoreVertical size={16} />
        </button>
      )}
    >
      {children}
    </PopoverMenu>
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
