import { useEffect, useState, type ReactNode } from 'react';
import { Check, Copy } from 'lucide-react';

// Shared look of the cue control panel (/cue/control) and its sections.

export const PANEL = 'mb-6 rounded-lg border border-[#2a2a2a] bg-[#161616] p-4';
// Shape only — add one text size + color per use.
export const FIELD_BASE =
  'box-border min-w-0 rounded-md border border-[#2a2a2a] bg-[#111] px-2.5 py-[7px] outline-none focus:border-white/30 disabled:opacity-40';
export const FIELD = `${FIELD_BASE} text-[13px] text-white`;
// Shape only — pair with exactly one color set below.
export const BUTTON_BASE =
  'flex cursor-pointer items-center gap-1.5 rounded-md border bg-transparent px-3 py-[7px] text-[13px] font-semibold disabled:cursor-default disabled:opacity-40';
export const GHOST_BUTTON = `${BUTTON_BASE} border-white/15 text-[#aaa] enabled:hover:text-white`;
export const PRIMARY_BUTTON = `${BUTTON_BASE} border-green-500/40 text-green-400 enabled:hover:bg-green-500/10`;
export const DANGER_BUTTON = `${BUTTON_BASE} border-red-500/40 text-red-400 enabled:hover:bg-red-500/10`;
/** A button waiting for its confirming second click. */
export const ARMED_BUTTON = `${BUTTON_BASE} border-amber-400/70 text-amber-300`;

export function SectionLabel({ children }: { readonly children: ReactNode }) {
  return <div className="mb-2 text-[11px] font-bold tracking-wide text-[#777] uppercase">{children}</div>;
}

/** A read-only URL with a copy button. */
export function CopyField({ label, value }: { readonly label: string; readonly value: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const id = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(id);
  }, [copied]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
    } catch {
      // Clipboard blocked: the URL is still selectable in the field.
    }
  }
  return (
    <div className="flex items-center gap-2">
      <span className="w-[84px] shrink-0 text-xs text-[#888]">{label}</span>
      <input
        readOnly
        value={value}
        onFocus={(e) => e.currentTarget.select()}
        aria-label={`${label} URL`}
        className={`${FIELD_BASE} flex-1 text-xs text-[#aaa]`}
      />
      <button
        type="button"
        onClick={() => void copy()}
        aria-label={`Copy ${label} URL`}
        title="Copy"
        className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md border border-[#2a2a2a] bg-[#111] text-[#888] hover:text-white"
      >
        {copied ? <Check size={14} className="text-[#22c55e]" /> : <Copy size={14} />}
      </button>
    </div>
  );
}
