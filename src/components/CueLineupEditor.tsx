import { useEffect, useMemo, useState, type InputHTMLAttributes } from 'react';
import { ArrowDownToLine, ChevronLeft, EyeOff, Trash2, UserPlus } from 'lucide-react';
import {
  OFF_ROLE,
  collectRoleOptions,
  formatCueTime,
  nextPlayerId,
  parseCueTime,
  songNumbers,
  type CueDraftRow,
} from '../lib/cueSheet';
import type { CuePlayer } from '../types/cue';
import { FIELD_BASE, GHOST_BUTTON } from './cuePanelUi';

const ROLE_LIST_ID = 'cue-lineup-roles';

const HEADER_ICON_BUTTON =
  'flex size-7 shrink-0 cursor-pointer items-center justify-center rounded border-none bg-transparent p-0 text-[#777] enabled:hover:bg-white/10 enabled:hover:text-white disabled:cursor-default disabled:opacity-30';
const HEADER_REMOVE_BUTTON = `${HEADER_ICON_BUTTON} enabled:hover:text-red-400`;

// The song column sticks to the left while the player columns scroll sideways.
// Shape only — add one z-index per use: body cells z-10, player headers z-20, the corner z-30.
const STICKY_CELL = 'sticky left-0 bg-[#161616]';
const ROLE_ON = 'text-white';
const ROLE_OFF = 'text-[#666] italic';

/** A role cell: a text input with the role suggestions, dimmed when the player sits the song out. */
export function RoleInput({ value, ...props }: InputHTMLAttributes<HTMLInputElement> & { readonly value: string }) {
  return (
    <input
      {...props}
      value={value}
      maxLength={60}
      placeholder="—"
      className={`${FIELD_BASE} w-full text-[13px] ${value.trim() === OFF_ROLE ? ROLE_OFF : ROLE_ON}`}
    />
  );
}

/** The `<datalist>` role inputs point at with `list={id}`. */
export function RoleDatalist({ id, options }: { readonly id: string; readonly options: string[] }) {
  return (
    <datalist id={id}>
      {options.map((role) => (
        <option key={role} value={role} />
      ))}
    </datalist>
  );
}

export interface LineupChange {
  rows: CueDraftRow[];
  players: CuePlayer[];
}

/**
 * The cue sheet editor in Lineup mode: one row per cue, one column per player, and
 * each cell that player's role for the song (a preset or anything typed).
 */
export function CueLineupEditor({
  rows,
  players,
  onChange,
}: {
  readonly rows: CueDraftRow[];
  readonly players: CuePlayer[];
  readonly onChange: (change: LineupChange) => void;
}) {
  const numbers = songNumbers(rows);
  const [addedPlayerId, setAddedPlayerId] = useState<string | null>(null);
  useEffect(() => {
    if (addedPlayerId) document.getElementById(`lineup-player-${addedPlayerId}`)?.focus();
  }, [addedPlayerId]);

  const roleOptions = useMemo(() => collectRoleOptions(rows.map((r) => r.roles)), [rows]);

  function setPlayers(next: CuePlayer[]) {
    onChange({ rows, players: next });
  }

  function addPlayer() {
    const player = { id: nextPlayerId(players), name: '' };
    setPlayers([...players, player]);
    setAddedPlayerId(player.id);
  }

  function renamePlayer(id: string, name: string) {
    setPlayers(players.map((p) => (p.id === id ? { ...p, name } : p)));
  }

  function movePlayerLeft(index: number) {
    if (index <= 0) return;
    const next = [...players];
    [next[index - 1], next[index]] = [next[index], next[index - 1]];
    setPlayers(next);
  }

  function removePlayer(player: CuePlayer, index: number) {
    const roleCount = rows.filter((r) => r.roles[player.id]?.trim()).length;
    const name = player.name.trim() || `player ${index + 1}`;
    if (roleCount > 0 && !window.confirm(`Remove ${name} and their ${roleCount} ${roleCount === 1 ? 'role' : 'roles'}?`)) {
      return;
    }
    onChange({
      players: players.filter((p) => p.id !== player.id),
      rows: rows.map((r) => {
        if (!(player.id in r.roles)) return r;
        const roles = { ...r.roles };
        delete roles[player.id];
        return { ...r, roles };
      }),
    });
  }

  function setRole(rowId: string, playerId: string, role: string) {
    onChange({
      players,
      rows: rows.map((r) => (r.id === rowId ? { ...r, roles: { ...r.roles, [playerId]: role } } : r)),
    });
  }

  /** Copies the column's first song role to every empty song cell; blanks (MC talk) are left alone. */
  function fillDown(playerId: string) {
    const first = rows.find((r) => !r.blank && r.roles[playerId]?.trim())?.roles[playerId];
    if (!first) return;
    onChange({
      players,
      rows: rows.map((r) =>
        r.blank || r.roles[playerId]?.trim() ? r : { ...r, roles: { ...r.roles, [playerId]: first } },
      ),
    });
  }

  return (
    <div>
      <RoleDatalist id={ROLE_LIST_ID} options={roleOptions} />
      <div className="mb-3 max-h-[420px] overflow-auto rounded-md border border-[#2a2a2a]">
        <table className="w-full border-separate border-spacing-0 text-[13px]">
          <thead>
            <tr>
              <th
                className={`${STICKY_CELL} top-0 z-30 w-[120px] border-b sm:w-[220px] border-[#2a2a2a] px-2 py-2 text-left align-bottom text-[11px] font-semibold text-[#666]`}
              >
                Song
              </th>
              {players.map((player, p) => {
                const hasRole = rows.some((r) => !r.blank && r.roles[player.id]?.trim());
                return (
                  <th
                    key={player.id}
                    className="sticky top-0 z-20 min-w-[150px] border-b border-l border-[#2a2a2a] bg-[#161616] p-1.5 text-left align-bottom font-normal"
                  >
                    <input
                      id={`lineup-player-${player.id}`}
                      value={player.name}
                      onChange={(e) => renamePlayer(player.id, e.target.value)}
                      placeholder={`Player ${p + 1}`}
                      aria-label={`Name of player ${p + 1}`}
                      maxLength={40}
                      className={`${FIELD_BASE} mb-1 w-full text-[13px] font-semibold text-white`}
                    />
                    <div className="flex items-center gap-0.5">
                      <button
                        type="button"
                        disabled={p === 0}
                        onClick={() => movePlayerLeft(p)}
                        aria-label={`Move ${player.name || `player ${p + 1}`} left`}
                        title="Move left"
                        className={HEADER_ICON_BUTTON}
                      >
                        <ChevronLeft size={14} />
                      </button>
                      <button
                        type="button"
                        disabled={!hasRole}
                        onClick={() => fillDown(player.id)}
                        aria-label={`Fill empty roles for ${player.name || `player ${p + 1}`}`}
                        title="Fill every empty song cell with this player's first role"
                        className={HEADER_ICON_BUTTON}
                      >
                        <ArrowDownToLine size={14} />
                      </button>
                      <button
                        type="button"
                        onClick={() => removePlayer(player, p)}
                        aria-label={`Remove ${player.name || `player ${p + 1}`}`}
                        title="Remove player"
                        className={`${HEADER_REMOVE_BUTTON} ml-auto`}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </th>
                );
              })}
              <th className="sticky top-0 z-20 w-full border-b border-l border-[#2a2a2a] bg-[#161616] p-1.5 text-left align-bottom">
                <button type="button" onClick={addPlayer} className={`${GHOST_BUTTON} whitespace-nowrap`}>
                  <UserPlus size={14} />
                  Add player
                </button>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => {
              const startMs = parseCueTime(row.time);
              const label = row.blank
                ? row.title || 'Blank'
                : [row.artist, row.title].filter((t) => t.trim()).join(' – ') || 'Untitled';
              return (
                <tr key={row.id}>
                  <td className={`${STICKY_CELL} z-10 border-b border-[#2a2a2a] px-2 py-1.5`}>
                    <div className="flex items-center gap-2">
                      <span className="flex w-5 shrink-0 text-xs text-[#666]">
                        {row.blank ? <EyeOff size={13} aria-label="Blank" /> : numbers[i]}
                      </span>
                      <span className="hidden w-12 shrink-0 font-mono text-xs text-[#888] sm:inline">
                        {startMs === null ? '—' : formatCueTime(startMs)}
                      </span>
                      <span className={`max-w-[84px] truncate sm:max-w-[150px] ${row.blank ? 'text-[#888] italic' : 'text-white'}`} title={label}>
                        {label}
                      </span>
                    </div>
                  </td>
                  {players.map((player, p) => {
                    const role = row.roles[player.id] ?? '';
                    return (
                      <td key={player.id} className="border-b border-l border-[#2a2a2a] p-1">
                        <RoleInput
                          value={role}
                          list={ROLE_LIST_ID}
                          onChange={(e) => setRole(row.id, player.id, e.target.value)}
                          aria-label={`${player.name || `Player ${p + 1}`}'s role, row ${i + 1}`}
                        />
                      </td>
                    );
                  })}
                  <td className="border-b border-l border-[#2a2a2a]" />
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="m-0 mb-3 text-xs text-[#666]">
        Add a column per player, then pick or type their role for each song. Songs are edited in Cue mode. Leave a cell empty when it doesn&apos;t
        matter, or pick <em>Off</em> for a song they sit out.{' '}
        <ArrowDownToLine size={11} className="inline align-[-1px]" /> fills a player&apos;s empty song cells with their first
        role. The lineup shows in the song list here only, not on the overlays.
      </p>
    </div>
  );
}
