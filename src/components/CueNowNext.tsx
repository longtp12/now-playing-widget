import type { ReactNode } from 'react';
import { EyeOff, Music } from 'lucide-react';
import type { MediaStatus } from '../hooks/useObs';
import { cueLengthMs, describeTransition, formatCueTime, isBreakCue, OFF_ROLE } from '../lib/cueSheet';
import { effectiveTransition, type PlaylistWait } from '../lib/playlistPlayer';
import type { Cue, CuePlayer } from '../types/cue';

/** The Up next card turns amber this close to the next song. */
const SOON_MS = 10_000;

type Tone = 'live' | 'idle' | 'wait';

const STATUS_TEXT: Record<Tone, string> = {
  live: 'text-green-400',
  idle: 'text-[#888]',
  wait: 'text-amber-300',
};

const NEXT_CARD: Record<'calm' | 'soon', string> = {
  calm: 'border-[#2a2a2a] bg-[#1e1e1e]',
  soon: 'border-amber-400/45 bg-amber-400/[0.06]',
};

/** `panel`: the Playback section of /cue/control. `stage`: /cue/stage, filling a monitor. */
export type NowNextSize = 'panel' | 'stage';

/** Every size-dependent class string, per size. */
const SIZES: Record<NowNextSize, Record<string, string>> = {
  panel: {
    label: 'text-[11px]',
    chip: 'text-xs',
    nowArt: 'size-16 sm:size-28',
    nextArt: 'size-12 sm:size-16',
    icon: 'size-7',
    title: 'text-2xl sm:text-[32px]',
    artist: 'text-base sm:text-lg',
    remaining: 'text-2xl sm:text-[40px]',
    elapsed: 'text-xs sm:text-[13px]',
    nextTitle: 'text-xl sm:text-[22px]',
    nextArtist: 'text-[15px]',
    until: 'text-2xl sm:text-[26px]',
    gap: 'mt-4',
  },
  stage: {
    label: 'text-[length:clamp(11px,1cqw,18px)]',
    chip: 'text-[length:clamp(12px,1cqw,18px)]',
    nowArt: 'size-[clamp(96px,14cqw,280px)]',
    nextArt: 'size-[clamp(56px,6.5cqw,130px)]',
    icon: 'size-1/3',
    title: 'text-[length:clamp(32px,5.5cqw,104px)]',
    artist: 'text-[length:clamp(18px,2.2cqw,40px)]',
    remaining: 'text-[length:clamp(44px,8cqw,150px)]',
    elapsed: 'text-[length:clamp(12px,1.1cqw,20px)]',
    nextTitle: 'text-[length:clamp(22px,3cqw,56px)]',
    nextArtist: 'text-[length:clamp(15px,1.6cqw,28px)]',
    until: 'text-[length:clamp(28px,4cqw,76px)]',
    gap: 'mt-[clamp(16px,2.5vh,40px)]',
  },
};

const LABEL = 'font-bold tracking-wide uppercase';
const CHIP = 'rounded-md border px-2 py-0.5';

interface CueNowNextProps {
  readonly cues: Cue[];
  readonly players: ReadonlyArray<CuePlayer>;
  readonly numbers: (number | null)[];
  readonly songCount: number;
  /** The cue playing (or last played), or -1. */
  readonly currentIndex: number;
  readonly cursorMs: number | null;
  readonly media: MediaStatus | null;
  readonly wait: PlaylistWait | null;
  readonly playlist: boolean;
  /** Buttons for a gap or a break (Start now, Hold), shown on the Up next card. */
  readonly actions?: ReactNode;
  readonly size?: NowNextSize;
}

/**
 * The playing song and the one after it, big enough to read at a glance while performing:
 * title, artist, lineup roles, time left, and how and when the next song comes in.
 */
export function CueNowNext({
  cues,
  players,
  numbers,
  songCount,
  currentIndex,
  cursorMs,
  media,
  wait,
  playlist,
  actions,
  size = 'panel',
}: CueNowNextProps) {
  if (cues.length === 0) return null;
  const z = SIZES[size];
  const cue = cues[currentIndex] as Cue | undefined;
  const playing = media?.state === 'playing';
  const ended = media?.ended === true;
  const stopped = !media || media.state === 'stopped';

  // ── Now ──
  let tone: Tone = playing ? 'live' : 'idle';
  let status = playing ? 'Now playing' : 'Paused';
  if (wait?.kind === 'hold') [tone, status] = ['wait', 'Break'];
  else if (wait?.kind === 'gap') [tone, status] = ['wait', wait.leadIn ? 'Lead-in' : 'Gap'];
  else if (ended) [tone, status] = ['idle', 'Ended'];
  else if (stopped) [tone, status] = ['idle', 'Stopped'];

  const lengthMs = cue ? cueLengthMs(cues, currentIndex, media?.durationMs ?? null) : 0;
  const elapsedMs = cue && cursorMs !== null ? Math.min(Math.max(cursorMs - cue.startMs, 0), lengthMs) : 0;
  const showRemaining = cue && !wait && !ended && lengthMs > 0;

  // ── Next ──
  const nextIndex = wait ? wait.nextIndex : currentIndex + 1;
  const next = cues[nextIndex] as Cue | undefined;
  const afterNext = next?.blank ? cues.slice(nextIndex + 1).find((c) => !c.blank) : undefined;

  /** Time until the next cue starts, or null when it waits for Play (or isn't counting). */
  let untilMs: number | null = null;
  let untilLabel = 'until next';
  let how: string | null = null;
  let waitsForPlay = false;

  if (wait?.kind === 'gap') {
    untilMs = wait.until - Date.now();
    untilLabel = 'starts in';
    how = wait.leadIn ? 'lead-in' : describeTransition(effectiveTransition(cues[nextIndex - 1]));
  } else if (wait?.kind === 'hold') {
    waitsForPlay = true;
    const held = cues[nextIndex - 1]?.next;
    how = held?.type === 'hold' ? describeTransition(held) : 'break';
  } else if (ended) {
    waitsForPlay = true;
  } else if (next && cursorMs !== null && !stopped) {
    if (!cue || !playlist) {
      untilMs = next.startMs - cursorMs;
    } else {
      const t = effectiveTransition(cue);
      how = describeTransition(t);
      const endMs = cue.startMs + lengthMs;
      if (t.type === 'crossfade') untilMs = next.startMs - cursorMs;
      else if (t.type === 'gap') untilMs = endMs - cursorMs + t.ms;
      else untilMs = endMs - cursorMs;
      if (t.type === 'hold') untilLabel = 'until break';
    }
  }
  if (untilMs !== null) untilMs = Math.max(0, untilMs);
  const soon = Boolean(wait) || ended || (playing && untilMs !== null && untilMs <= SOON_MS);
  // A cold start or a break comes in when this song ends: the time left above already says when.
  const remainingMs = showRemaining ? lengthMs - elapsedMs : null;
  const showUntil = untilMs !== null && (remainingMs === null || Math.abs(untilMs - remainingMs) >= 1000);

  return (
    <div className={size === 'panel' ? 'mb-4' : ''}>
      {/* Now */}
      <div className="flex min-w-0 items-center gap-4">
        <CueArt cue={cue} box={z.nowArt} icon={z.icon} />
        <div className="min-w-0 flex-1">
          <div className={`${LABEL} ${z.label} ${STATUS_TEXT[tone]}`}>
            {status}
            {cue && !cue.blank && ` · song ${numbers[currentIndex]} of ${songCount}`}
          </div>
          {cue ? (
            <>
              <div className={`my-0.5 line-clamp-2 leading-tight font-bold break-words ${z.title}`}>
                {cue.blank ? cue.title || 'Blank' : cue.title || 'Untitled'}
              </div>
              <div className={`truncate text-[#aaa] ${z.artist}`}>
                {cue.blank ? (isBreakCue(cue) ? 'Music stopped · overlays hidden' : 'Overlays hidden') : cue.artist}
              </div>
              <Roles cue={cue} players={players} text={z.chip} />
            </>
          ) : (
            <div className={`my-0.5 truncate leading-tight font-bold text-[#aaa] ${z.title}`}>
              {stopped ? 'Not playing' : 'Before the first song'}
            </div>
          )}
        </div>
        {showRemaining && (
          <div className="shrink-0 text-right">
            <div className={`font-mono leading-none font-bold tabular-nums ${z.remaining}`}>
              -{formatCueTime(Math.max(0, lengthMs - elapsedMs))}
            </div>
            <div className={`mt-1 text-[#888] ${z.elapsed}`}>{formatCueTime(elapsedMs)} elapsed</div>
          </div>
        )}
      </div>

      {/* Next */}
      {next ? (
        <div
          className={`${z.gap} flex min-w-0 flex-wrap items-center gap-x-4 gap-y-3 rounded-lg border px-3.5 py-3 ${NEXT_CARD[soon ? 'soon' : 'calm']}`}
        >
          <div className="flex min-w-0 flex-1 basis-[260px] items-center gap-3.5">
            <CueArt cue={next} box={z.nextArt} icon={z.icon} />
            <div className="min-w-0 flex-1">
              <div className={`${LABEL} ${z.label} text-[#888]`}>
                Up next · {next.blank ? 'blank' : `song ${numbers[nextIndex]}`}
                {how && <span className={soon ? 'text-amber-300' : 'text-[#aaa]'}> · {how}</span>}
              </div>
              <div className={`my-0.5 truncate font-bold ${z.nextTitle}`}>
                {next.blank ? next.title || 'Blank' : next.title || 'Untitled'}
              </div>
              <div className={`truncate text-[#aaa] ${z.nextArtist}`}>
                {next.blank
                  ? isBreakCue(next)
                    ? next.breakMs
                      ? `${formatCueTime(next.breakMs)} of silence`
                      : 'Music stops until Play'
                    : 'Overlays hidden'
                  : next.artist}
                {afterNext && ` · then song ${numbers[cues.indexOf(afterNext)]}: ${afterNext.title || 'Untitled'}`}
              </div>
              {!next.blank && <Roles cue={next} players={players} text={z.chip} />}
            </div>
          </div>
          {(showUntil || waitsForPlay || actions) && (
            <div className="flex shrink-0 items-center gap-3">
              {showUntil && untilMs !== null && (
                <div className="text-right">
                  <div
                    className={`font-mono font-bold tabular-nums ${z.until} ${soon ? 'text-amber-300' : 'text-[#aaa]'}`}
                  >
                    {formatCueTime(untilMs)}
                  </div>
                  <div className={`text-[#888] ${z.elapsed}`}>{untilLabel}</div>
                </div>
              )}
              {waitsForPlay && !actions && <div className="text-[15px] font-semibold text-amber-300">Waits for Play</div>}
              {actions}
            </div>
          )}
        </div>
      ) : (
        <div className={`${z.gap} rounded-lg border border-dashed border-[#2a2a2a] px-3.5 py-3`}>
          <div className={`${LABEL} ${z.label} text-[#888]`}>Up next</div>
          <div className={`mt-0.5 font-bold text-[#aaa] ${z.nextTitle}`}>End of show</div>
        </div>
      )}
    </div>
  );
}

function CueArt({ cue, box, icon }: { readonly cue: Cue | undefined; readonly box: string; readonly icon: string }) {
  if (cue?.artUrl && !cue.blank) {
    return <img src={cue.artUrl} alt="" className={`${box} shrink-0 rounded-lg object-cover`} />;
  }
  return (
    <div className={`${box} flex shrink-0 items-center justify-center rounded-lg bg-[#1e1e1e] text-[#555]`}>
      {cue?.blank ? <EyeOff className={icon} /> : <Music className={icon} />}
    </div>
  );
}

/** Each player's role in `cue`, in lineup order; players with no role are left out. */
function Roles({ cue, players, text }: { readonly cue: Cue; readonly players: ReadonlyArray<CuePlayer>; readonly text: string }) {
  const roles = players.flatMap((p) => {
    const role = cue.roles[p.id]?.trim();
    return role ? [{ id: p.id, name: p.name, role }] : [];
  });
  if (roles.length === 0) return null;
  return (
    <div className="mt-2 flex flex-wrap gap-1.5">
      {roles.map((r) => (
        <span
          key={r.id}
          className={`${CHIP} ${text} ${r.role === OFF_ROLE ? 'border-[#222] bg-transparent text-[#555]' : 'border-[#2a2a2a] bg-[#111] text-[#aaa]'}`}
        >
          {r.name}: {r.role}
        </span>
      ))}
    </div>
  );
}
