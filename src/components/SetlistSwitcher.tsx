import { useState } from 'react';
import { Plus, Copy, Pencil, Trash2, Check, ChevronDown } from 'lucide-react';
import { PopoverMenu, RowOverflowMenu, RowMenuItem } from './RowOverflowMenu';
import { nextListAfter, type SetlistMeta } from '../hooks/useSetlists';

// Shape only — pair with a color set below (never two color sets, Tailwind can't guarantee which wins).
const BUTTON_BASE =
  'cursor-pointer rounded-md border bg-transparent px-3 py-[5px] text-xs disabled:cursor-default disabled:opacity-40';
const BUTTON = `${BUTTON_BASE} border-white/15 text-[#aaa]`;
const BUTTON_RED = `${BUTTON_BASE} border-red-500/40 text-red-400`;
const BUTTON_GREEN = `${BUTTON_BASE} border-green-500/40 text-green-400`;

type Mode = 'idle' | 'create' | 'rename' | 'delete';

/**
 * Picks which set list is live and manages the lists. Swapping is immediate on purpose:
 * the previous list stays saved, so a mis-tap is undone by swapping back.
 */
export function SetlistSwitcher({
  lists,
  activeId,
  onSwitch,
  onCreate,
  onDuplicate,
  onRename,
  onDelete,
}: {
  readonly lists: SetlistMeta[];
  readonly activeId: number | null;
  readonly onSwitch: (id: number) => Promise<void>;
  readonly onCreate: (name: string) => Promise<void>;
  readonly onDuplicate: (id: number) => Promise<void>;
  readonly onRename: (id: number, name: string) => Promise<void>;
  readonly onDelete: (id: number) => Promise<void>;
}) {
  const [mode, setMode] = useState<Mode>('idle');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const active = lists.find((l) => l.id === activeId) ?? null;
  const takeOver = active && lists.length > 1 ? nextListAfter(lists, active.id) : undefined;

  async function run(action: () => Promise<void>, failMessage: string) {
    setBusy(true);
    setError(null);
    try {
      await action();
      setMode('idle');
    } catch {
      setError(failMessage);
    } finally {
      setBusy(false);
    }
  }

  function open(next: Mode, initialName = '') {
    setError(null);
    setName(initialName);
    setMode(next);
  }

  function submitName() {
    const trimmed = name.trim();
    if (!trimmed) return;
    if (mode === 'create') void run(() => onCreate(trimmed), "Couldn't create the list.");
    else if (mode === 'rename' && active) void run(() => onRename(active.id, trimmed), "Couldn't rename the list.");
  }

  return (
    <div className="mb-4">
      <div className="flex items-center gap-2">
        <span className="shrink-0 text-[11px] text-[#666]">Live set list</span>
        <PopoverMenu
          align="left"
          matchTriggerWidth
          renderTrigger={({ ref, onClick, open }) => (
            <button
              ref={ref}
              onClick={onClick}
              disabled={!active || busy}
              aria-label="Live set list"
              aria-haspopup="menu"
              aria-expanded={open}
              className="flex h-10 min-w-0 flex-1 cursor-pointer items-center justify-between gap-2 rounded-lg border border-[#333] bg-[#1e1e1e] px-3 text-left text-[13px] text-white disabled:cursor-default disabled:opacity-60"
            >
              <span className="truncate">
                {active ? active.name : 'Loading…'}
                {active && <span className="ml-1.5 text-[#888]">({active.count})</span>}
              </span>
              <ChevronDown size={14} className="shrink-0 text-[#888]" />
            </button>
          )}
        >
          {lists.map((l) => (
            <RowMenuItem
              key={l.id}
              icon={l.id === activeId ? <Check size={14} /> : <span className="size-3.5" />}
              label={`${l.name} (${l.count})`}
              active={l.id === activeId}
              onClick={() => {
                if (l.id === activeId) return;
                setError(null);
                onSwitch(l.id).catch(() => setError("Couldn't switch lists."));
              }}
            />
          ))}
        </PopoverMenu>
        <RowOverflowMenu>
          <RowMenuItem icon={<Plus size={14} />} label="New list" onClick={() => open('create')} />
          <RowMenuItem
            icon={<Copy size={14} />}
            label="Duplicate"
            disabled={!active}
            onClick={() => active && void run(() => onDuplicate(active.id), "Couldn't duplicate the list.")}
          />
          <RowMenuItem
            icon={<Pencil size={14} />}
            label="Rename"
            disabled={!active}
            onClick={() => active && open('rename', active.name)}
          />
          <RowMenuItem
            icon={<Trash2 size={14} />}
            label="Delete"
            disabled={!active || lists.length <= 1}
            onClick={() => open('delete')}
          />
        </RowOverflowMenu>
      </div>

      {(mode === 'create' || mode === 'rename') && (
        <div className="mt-2 flex items-center gap-2">
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') submitName();
              else if (e.key === 'Escape') setMode('idle');
            }}
            placeholder="List name"
            maxLength={60}
            autoFocus
            autoComplete="off"
            className="min-w-0 flex-1 rounded-lg border border-[#333] bg-[#1e1e1e] px-3 py-2 text-base text-white outline-none"
          />
          <button onClick={submitName} disabled={busy || !name.trim()} className={BUTTON_GREEN}>
            {mode === 'create' ? 'Create' : 'Save'}
          </button>
          <button onClick={() => setMode('idle')} disabled={busy} className={BUTTON}>Cancel</button>
        </div>
      )}

      {mode === 'delete' && active && (
        <div className="mt-2 rounded-lg border border-red-500/35 bg-[#1e1414] px-3 py-2.5">
          <div className="mb-2 text-xs text-neutral-300">
            Delete <strong className="text-white">{active.name}</strong> and its play history?
            {takeOver && (
              <> <strong className="text-white">{takeOver.name}</strong> goes live instead — the overlays update immediately.</>
            )}
          </div>
          <div className="flex gap-2">
            <button
              onClick={() => void run(() => onDelete(active.id), "Couldn't delete the list.")}
              disabled={busy}
              className={BUTTON_RED}
            >
              {busy ? 'Deleting…' : 'Yes, delete'}
            </button>
            <button onClick={() => setMode('idle')} disabled={busy} className={BUTTON}>Cancel</button>
          </div>
        </div>
      )}

      {error && <div className="mt-2 text-xs text-red-400">{error}</div>}
    </div>
  );
}
