import { useEffect, useState, type ReactNode } from "react";
import { ChevronDown, ChevronUp, Guitar, Plus, Send, X } from "lucide-react";
import {
  SCENE_COUNT,
  describeTone,
  keepChangeValid,
  toAmperoTone,
  toneAt,
} from "../lib/ampero";
import { formatCueTimeExact, parseCueTime } from "../lib/cueSheet";
import { useAmperoContext } from "../hooks/useAmpero";
import { SongWaveform } from "./SongWaveform";
import { PatchSelect, SMALL_FIELD, SceneChips } from "./amperoInputs";
import type { AmperoChange, AmperoTone } from "../types/ampero";

const OPT_IN_BUTTON =
  "flex cursor-pointer items-center gap-1.5 rounded-md border border-transparent bg-transparent px-1.5 py-0.5 text-[11px] text-[#666] enabled:hover:text-white disabled:cursor-default disabled:opacity-40";
const SUMMARY_BUTTON =
  "flex max-w-full min-w-0 cursor-pointer items-center gap-1.5 rounded-md border border-sky-400/30 bg-sky-400/10 px-2 py-0.5 text-[11px] text-sky-300 hover:border-sky-400/60";
const SMALL_BUTTON =
  "flex cursor-pointer items-center gap-1 rounded-md border bg-transparent px-2 py-1 text-[11px] font-semibold disabled:cursor-default disabled:opacity-40";
const SMALL_GHOST = `${SMALL_BUTTON} border-white/15 text-[#aaa] enabled:hover:text-white`;
const ICON_BUTTON =
  "flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md border border-transparent bg-transparent text-[#888] hover:text-white";

/**
 * A song's Ampero tone (`AmperoTone`): the patch it loads, the scene it starts on and, in cue
 * mode, scene changes at set times into the song. Empty by default: the song leaves the
 * pedal alone. Opens into an editor under the row; "Send now" tries the tone on the pedal.
 */
export function AmperoToneField({
  value,
  onChange,
  label,
  withMarks,
  loadFile,
  header,
  disabled = false,
}: {
  readonly value: AmperoTone | undefined;
  readonly onChange: (tone: AmperoTone | undefined) => void;
  /** Names the song, for screen readers. */
  readonly label: string;
  /** Cue mode: scene changes during the song. */
  readonly withMarks: boolean;
  /** Playlist songs: reads the song file, for placing the scene changes on its waveform. */
  readonly loadFile?: () => Promise<File>;
  /** The song's title block, on the left of the tone summary; the open editor spans under both. */
  readonly header?: ReactNode;
  readonly disabled?: boolean;
}) {
  const ampero = useAmperoContext();
  const [open, setOpen] = useState(false);
  const names = ampero?.patchNames ?? null;

  function update(next: AmperoTone) {
    onChange(toAmperoTone(next, withMarks));
  }

  if (!value && !open) {
    return (
      <div className="flex min-w-0 items-center gap-3">
        {header && <div className="min-w-0 flex-1">{header}</div>}
        <button
          type="button"
          disabled={disabled}
          onClick={() => setOpen(true)}
          aria-label={`Set an Ampero tone for ${label}`}
          title="Leaves the Ampero alone. Click to pick a patch and scenes for this song"
          className={OPT_IN_BUTTON}
        >
          <Guitar size={14} />
          Ampero tone
        </button>
      </div>
    );
  }

  const tone = value ?? {};
  const marks = tone.marks ?? [];

  return (
    <div className="flex w-full min-w-0 flex-col gap-2">
      <div className="flex min-w-0 items-center gap-1">
        {header && <div className="mr-2 min-w-0 flex-1">{header}</div>}
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          aria-label={`Ampero tone of ${label}`}
          title={open ? "Close" : "Edit the Ampero tone"}
          className={SUMMARY_BUTTON}
        >
          <Guitar size={14} className="shrink-0" />
          <span className="truncate">
            {describeTone(value, names) || "No tone yet"}
          </span>
          {open ? (
            <ChevronUp size={14} className="shrink-0" />
          ) : (
            <ChevronDown size={14} className="shrink-0" />
          )}
        </button>
        {value && (
          <button
            type="button"
            disabled={!ampero?.canSend}
            onClick={() =>
              ampero?.apply(
                { patch: tone.patch, scene: tone.scene },
                { forcePatch: true },
              )
            }
            aria-label={`Send the Ampero tone of ${label} now`}
            title={
              ampero?.canSend
                ? "Send this patch and start scene to the Ampero now"
                : "Connect the Ampero first"
            }
            className={`${ICON_BUTTON} disabled:cursor-default disabled:opacity-30`}
          >
            <Send size={14} />
          </button>
        )}
        <button
          type="button"
          onClick={() => {
            setOpen(false);
            onChange(undefined);
          }}
          aria-label={`Remove the Ampero tone of ${label}`}
          title="Remove: this song leaves the Ampero alone"
          className={ICON_BUTTON}
        >
          <X size={14} />
        </button>
      </div>

      {open && (
        <div className="flex flex-col gap-3 rounded-md border border-[#2a2a2a] bg-[#111] p-3">
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
            <label className="flex min-w-0 items-center gap-2 text-[11px] text-[#888]">
              <span className="w-16 shrink-0">Patch</span>
              <PatchSelect
                value={tone.patch}
                onChange={(patch) => update({ ...tone, patch })}
                names={names}
                keepLabel="Keep the current patch"
                label={`Ampero patch for ${label}`}
                disabled={disabled}
                className="w-80 max-w-full"
              />
            </label>
            <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#888]">
              <span className="shrink-0">Starts on</span>
              <SceneChips
                value={tone.scene}
                keepLabel="Patch default"
                keepTitle="Start on whatever scene the patch opens with"
                disabled={disabled}
                label={`Start scene for ${label}`}
                onChange={(scene) => update({ ...tone, scene })}
              />
            </div>
          </div>
          {!names && (
            <p className="m-0 text-[11px] text-[#666]">
              Read the patches from the Ampero panel to see their names here.
            </p>
          )}
          {withMarks && (
            <div className="flex flex-col gap-1.5 text-[11px] text-[#888]">
              <span>
                Changes during the song (time from the song's start). A patch
                change can drop the sound for a moment; a scene change doesn't.
              </span>
              {loadFile && (
                <SongWaveform
                  loadFile={loadFile}
                  tone={tone}
                  marks={marks}
                  onMarksChange={(next) => update({ ...tone, marks: next })}
                  label={label}
                />
              )}
              {marks.length > 0 && (
                <div className="flex flex-col gap-1.5">
                  {marks.map((mark, i) => (
                    <MarkRow
                      key={`${mark.atMs}-${i}`}
                      mark={mark}
                      names={names}
                      disabled={disabled}
                      label={`${label}, change ${i + 1}`}
                      onChange={(next) =>
                        update({
                          ...tone,
                          marks: marks.map((m, j) => (j === i ? next : m)),
                        })
                      }
                      onRemove={() =>
                        update({
                          ...tone,
                          marks: marks.filter((_, j) => j !== i),
                        })
                      }
                    />
                  ))}
                </div>
              )}
              <button
                type="button"
                disabled={disabled}
                onClick={() => {
                  const atMs = (marks.at(-1)?.atMs ?? 0) + 30_000;
                  const before = toneAt(tone, atMs).scene ?? 0;
                  update({
                    ...tone,
                    marks: [
                      ...marks,
                      { atMs, scene: (before + 1) % SCENE_COUNT },
                    ],
                  });
                }}
                className={`${SMALL_GHOST} self-start`}
              >
                <Plus size={14} />
                Add a change
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** One change: a time into the song (committed on blur or Enter), a patch and/or a scene. */
function MarkRow({
  mark,
  names,
  disabled,
  label,
  onChange,
  onRemove,
}: {
  readonly mark: AmperoChange;
  readonly names: ReadonlyArray<string> | null;
  readonly disabled: boolean;
  readonly label: string;
  readonly onChange: (mark: AmperoChange) => void;
  readonly onRemove: () => void;
}) {
  const [text, setText] = useState(() => formatCueTimeExact(mark.atMs));
  useEffect(() => setText(formatCueTimeExact(mark.atMs)), [mark.atMs]);
  const bad = parseCueTime(text) === null;

  function commit() {
    const ms = parseCueTime(text);
    if (ms === null) {
      setText(formatCueTimeExact(mark.atMs));
      return;
    }
    if (ms !== mark.atMs) onChange({ ...mark, atMs: ms });
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <input
        value={text}
        disabled={disabled}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") commit();
        }}
        placeholder="1:12"
        aria-label={`Time of ${label}`}
        title="Time from the start of the song, e.g. 1:12"
        className={`${SMALL_FIELD} w-20 font-mono ${bad ? "text-red-400" : "text-white"}`}
      />
      <PatchSelect
        value={mark.patch}
        onChange={(patch) =>
          onChange(keepChangeValid({ ...mark, patch }, mark.scene ?? 0))
        }
        names={names}
        keepLabel="Same patch"
        label={`Patch for ${label}`}
        disabled={disabled}
        className="w-44"
      />
      <SceneChips
        value={mark.scene}
        keepLabel={mark.patch !== undefined ? "Patch default" : undefined}
        keepTitle="The scene the new patch opens with"
        disabled={disabled}
        label={`Scene for ${label}`}
        onChange={(scene) => onChange({ ...mark, scene })}
      />
      <button
        type="button"
        onClick={onRemove}
        aria-label={`Remove ${label}`}
        title="Remove this change"
        className={ICON_BUTTON}
      >
        <X size={14} />
      </button>
    </div>
  );
}
