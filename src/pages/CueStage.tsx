import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import {
  FastForward,
  Maximize,
  Minimize,
  PanelLeft,
  PanelRight,
  Pause,
  Play,
  Rewind,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Square,
} from 'lucide-react';
import { CueAmperoTone } from '../components/CueAmperoTone';
import { CueNowNext } from '../components/CueNowNext';
import { CueProgressBar } from '../components/CueProgressBar';
import { useStoredPatchNames } from '../hooks/useAmpero';
import { useConfirm } from '../hooks/useConfirm';
import { mediaCursorNow, useObs, type ObsStatus } from '../hooks/useObs';
import { useTicker } from '../hooks/useTicker';
import {
  LEAD_IN_MS,
  LEAD_IN_STORAGE_KEY,
  NUDGE_MS,
  STAGE_WIDTH_MAX,
  STAGE_WIDTH_MIN,
  loadConnection,
  loadFlag,
  loadStageLayout,
  storeStageLayout,
  type StageLayout,
} from '../lib/cuePrefs';
import { currentCueIndex, isPlaylistShow, songNumbers } from '../lib/cueSheet';
import type { Cue, CuePlayer } from '../types/cue';

const NO_CUES: Cue[] = [];
const NO_PLAYERS: CuePlayer[] = [];

const DOT: Record<ObsStatus, string> = {
  connected: 'bg-[#22c55e]',
  connecting: 'bg-[#eab308]',
  error: 'bg-[#ef4444]',
};

const DOT_LABEL: Record<ObsStatus, string> = {
  connected: 'OBS connected',
  connecting: 'Connecting to OBS…',
  error: 'OBS not connected',
};

// Shape only — pair with exactly one color set below.
const STAGE_BUTTON =
  'flex min-w-0 flex-1 cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border bg-transparent py-[clamp(10px,2.2vh,30px)] text-[length:clamp(12px,1.1cqw,20px)] font-semibold disabled:cursor-default disabled:opacity-40';
type ButtonTone = 'idle' | 'play' | 'danger' | 'armed';
const BUTTON_TONE: Record<ButtonTone, string> = {
  idle: 'border-white/15 text-[#aaa] enabled:hover:bg-white/5 enabled:hover:text-white',
  play: 'border-green-500/45 text-green-400 enabled:hover:bg-green-500/10',
  danger: 'border-red-500/40 text-red-400 enabled:hover:bg-red-500/10',
  armed: 'border-amber-400/70 bg-amber-400/10 text-amber-300',
};
const BUTTON_ICON = 'size-[clamp(20px,2cqw,36px)]';

// Start now / Hold on the Up next card.
const WAIT_BUTTON =
  'flex cursor-pointer items-center gap-2 rounded-lg border px-[clamp(12px,1.4cqw,24px)] py-[clamp(8px,1.2vh,16px)] text-[length:clamp(14px,1.2cqw,22px)] font-semibold';
const WAIT_PRIMARY = `${WAIT_BUTTON} border-green-500 bg-green-500 text-[#0b0b0b] hover:bg-green-400`;
const WAIT_GHOST = `${WAIT_BUTTON} border-white/15 bg-transparent text-[#aaa] hover:text-white`;

const TOP_LINK =
  'flex cursor-pointer items-center gap-1.5 rounded-md border border-white/10 bg-transparent px-2.5 py-1.5 text-[length:clamp(13px,0.9cqw,16px)] text-[#aaa] no-underline hover:text-white';

function StageButton({
  tone,
  disabled,
  onClick,
  icon,
  label,
  className = '',
}: {
  readonly tone: ButtonTone;
  readonly disabled: boolean;
  readonly onClick: () => void;
  readonly icon: ReactNode;
  readonly label: string;
  readonly className?: string;
}) {
  return (
    <button type="button" disabled={disabled} onClick={onClick} className={`${STAGE_BUTTON} ${BUTTON_TONE[tone]} ${className}`}>
      {icon}
      {label}
    </button>
  );
}

/** Follows the browser's full screen state; the toggle needs a click (browsers allow no other way in). */
function useFullscreen() {
  const [on, setOn] = useState(() => document.fullscreenElement !== null);
  useEffect(() => {
    const sync = () => setOn(document.fullscreenElement !== null);
    document.addEventListener('fullscreenchange', sync);
    return () => document.removeEventListener('fullscreenchange', sync);
  }, []);
  function toggle() {
    const request = on ? document.exitFullscreen() : document.documentElement.requestFullscreen();
    request.catch((err: unknown) => console.error('[CueStage] full screen failed:', err));
  }
  return { on, toggle };
}

/** Keeps the monitor from sleeping mid-show while this page is visible. */
function useScreenWakeLock() {
  useEffect(() => {
    if (!('wakeLock' in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let cancelled = false;
    const acquire = () => {
      if (document.visibilityState !== 'visible') return;
      navigator.wakeLock
        .request('screen')
        .then((l) => {
          if (cancelled) void l.release();
          else lock = l;
        })
        .catch(() => {
          // Denied (battery saver, unsupported): the monitor follows its own sleep settings.
        });
    };
    acquire();
    document.addEventListener('visibilitychange', acquire);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', acquire);
      void lock?.release();
    };
  }, []);
}

/**
 * `/cue/stage`: the playing song, the next one and the transport, filling the monitor the
 * performer watches. It talks to the same local OBS as /cue/control (same saved connection)
 * but never plays audio, switches scenes or edits the show: in a playlist show its buttons
 * go to the control panel that plays the audio.
 */
export function CueStage() {
  const [conn] = useState(loadConnection);
  const { status, error, media, mediaError, show, showLoaded, mediaAction, seekMedia, nudgeMedia, playlistWait } = useObs(conn);
  const fullscreen = useFullscreen();
  useScreenWakeLock();
  const patchNames = useStoredPatchNames();
  // In full screen the stage can give up part of the screen to a chat dock.
  const [layout, setLayout] = useState<StageLayout>(loadStageLayout);
  function updateLayout(next: StageLayout) {
    setLayout(next);
    storeStageLayout(next);
  }
  const widthPct = fullscreen.on ? layout.widthPct : 100;
  // The slider sits in the stage it resizes, so a live resize would move it under the
  // pointer. Show the value while dragging and resize once the slider is let go.
  const [draftWidth, setDraftWidth] = useState<number | null>(null);
  function commitWidth() {
    if (draftWidth === null) return;
    updateLayout({ ...layout, widthPct: draftWidth });
    setDraftWidth(null);
  }

  const playing = media?.state === 'playing';
  useTicker(true, playing || playlistWait?.kind === 'gap' ? 250 : 1000);

  const cues = show?.cues ?? NO_CUES;
  const players = show?.players ?? NO_PLAYERS;
  const numbers = songNumbers(cues);
  const songCount = cues.filter((c) => !c.blank).length;
  const playlist = isPlaylistShow(show);
  const cursor = media ? mediaCursorNow(media) : null;
  const currentIndex = media && media.state !== 'stopped' && cursor !== null ? currentCueIndex(cues, cursor) : -1;

  // Jumps land a little early in a video show, as /cue/control's lead-in setting says.
  const [leadIn] = useState(() => loadFlag(LEAD_IN_STORAGE_KEY, true));
  const leadInMs = leadIn && !playlist ? LEAD_IN_MS : 0;
  // Counts a song as current from its lead-in, so Next after a jump moves on.
  const songIndex =
    media && media.state !== 'stopped' && cursor !== null ? currentCueIndex(cues, cursor + leadInMs + 250) : -1;

  const { armed, confirm } = useConfirm();
  const [playbackError, setPlaybackError] = useState<string | null>(null);
  const connected = status === 'connected';
  const canControl = connected && media !== null;

  function runPlayback(command: () => Promise<void>) {
    setPlaybackError(null);
    command().catch((err: unknown) => {
      setPlaybackError(err instanceof Error ? err.message : 'OBS rejected the command');
    });
  }

  function jumpTo(index: number) {
    const cue = cues[index];
    if (cue) runPlayback(() => seekMedia(Math.max(0, cue.startMs - leadInMs)));
  }

  function togglePlay() {
    if (!media) return;
    if (playing) runPlayback(() => mediaAction('pause'));
    else runPlayback(() => mediaAction(media.state === 'stopped' ? 'restart' : 'play'));
  }

  const problem = playbackError ?? (connected ? mediaError : null);
  const message = !connected
    ? status === 'connecting'
      ? 'Connecting to OBS…'
      : (error ?? 'OBS not connected. Set up the connection on the control panel.')
    : !showLoaded
      ? 'Loading the show…'
      : cues.length === 0
        ? 'No cue sheet in OBS yet. Load one on the control panel.'
        : null;

  return (
    <div
      className={`flex h-dvh overflow-hidden bg-[#0b0b0b] text-white ${layout.dockSide === 'left' ? 'justify-end' : 'justify-start'}`}
    >
      <style>{`html, body { width: 100%; height: 100%; margin: 0; }`}</style>
      {/* Sizes inside use cqw, so they follow the stage's width rather than the screen's. */}
      <div
        className="@container h-full w-[var(--stage-w)] shrink-0"
        style={{ '--stage-w': `${widthPct}%` } as CSSProperties}
      >
        <div className="flex h-full flex-col gap-[clamp(12px,2vh,32px)] px-[clamp(16px,2.5cqw,48px)] py-[clamp(12px,2vh,32px)]">
          {/* Top bar */}
          <div className="flex shrink-0 items-center justify-between gap-4 text-[length:clamp(13px,1cqw,18px)] text-[#888]">
            <div className="flex min-w-0 items-center gap-2">
              <span className={`inline-block size-2 shrink-0 rounded-full ${DOT[status]}`} />
              <span className="truncate">
                {DOT_LABEL[status]}
                {show?.name ? ` · ${show.name}` : ''}
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-3">
              {fullscreen.on && (
                <div className="flex items-center gap-2">
                  <label className="flex items-center gap-2 text-[length:clamp(13px,0.9cqw,16px)] text-[#aaa]">
                    Width
                    <input
                      type="range"
                      min={STAGE_WIDTH_MIN}
                      max={STAGE_WIDTH_MAX}
                      step={1}
                      value={draftWidth ?? layout.widthPct}
                      onChange={(e) => setDraftWidth(Number(e.target.value))}
                      onPointerUp={commitWidth}
                      onKeyUp={commitWidth}
                      onBlur={commitWidth}
                      className="w-[120px] cursor-pointer accent-[#aaa]"
                    />
                    <span className="w-[4ch] text-right font-mono tabular-nums">{draftWidth ?? layout.widthPct}%</span>
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      updateLayout({
                        ...layout,
                        dockSide: layout.dockSide === 'left' ? 'right' : 'left',
                      })
                    }
                    title={`Chat space on the ${layout.dockSide}. Click to move it to the ${layout.dockSide === 'left' ? 'right' : 'left'}.`}
                    className={TOP_LINK}
                  >
                    {layout.dockSide === 'left' ? <PanelLeft size={14} /> : <PanelRight size={14} />}
                    Chat {layout.dockSide}
                  </button>
                </div>
              )}
              <span className="font-mono text-[length:clamp(15px,1.4cqw,26px)] text-[#aaa] tabular-nums">
                {new Date().toLocaleTimeString([], {
                  hour: '2-digit',
                  minute: '2-digit',
                })}
              </span>
              <a href="/cue/control" target="_blank" rel="noreferrer" className={TOP_LINK}>
                <SlidersHorizontal size={14} />
                Control panel
              </a>
              <button type="button" onClick={fullscreen.toggle} className={TOP_LINK}>
                {fullscreen.on ? <Minimize size={14} /> : <Maximize size={14} />}
                {fullscreen.on ? 'Exit full screen' : 'Full screen'}
              </button>
            </div>
          </div>

          {message ? (
            <div className="flex flex-1 items-center justify-center text-center text-[length:clamp(18px,2cqw,32px)] text-[#888]">
              {message}
            </div>
          ) : (
            <>
              <div className="flex min-h-0 flex-1 flex-col justify-center">
                <CueNowNext
                  size="stage"
                  cues={cues}
                  players={players}
                  numbers={numbers}
                  songCount={songCount}
                  currentIndex={currentIndex}
                  cursorMs={cursor}
                  media={media}
                  wait={playlistWait}
                  playlist={playlist}
                  actions={
                    playlistWait && (
                      <>
                        <button
                          type="button"
                          onClick={() => runPlayback(() => mediaAction('play'))}
                          className={WAIT_PRIMARY}
                        >
                          <Play className={BUTTON_ICON} />
                          Start now
                        </button>
                        {playlistWait.kind === 'gap' && (
                          <button
                            type="button"
                            onClick={() => runPlayback(() => mediaAction('pause'))}
                            className={WAIT_GHOST}
                          >
                            <Pause className={BUTTON_ICON} />
                            Hold
                          </button>
                        )}
                      </>
                    )
                  }
                />
              </div>

              <CueAmperoTone cues={cues} currentIndex={currentIndex} cursorMs={cursor} names={patchNames} />

              <div className="shrink-0">
                <CueProgressBar
                  cues={cues}
                  currentIndex={currentIndex}
                  cursorMs={cursor}
                  playing={playing}
                  ended={media?.ended === true}
                  wait={playlistWait}
                  numbers={numbers}
                  totalMs={media?.durationMs ?? null}
                />
              </div>

              <div className="flex shrink-0 gap-[clamp(8px,1cqw,16px)]">
                <StageButton
                  tone={armed === 'prev' ? 'armed' : 'idle'}
                  disabled={!canControl || songIndex <= 0}
                  onClick={() => confirm('prev', () => jumpTo(songIndex - 1))}
                  icon={<SkipBack className={BUTTON_ICON} />}
                  label={armed === 'prev' ? 'Confirm' : 'Previous'}
                />
                <StageButton
                  tone="idle"
                  disabled={!canControl || media?.state === 'stopped'}
                  onClick={() => runPlayback(() => nudgeMedia(-NUDGE_MS))}
                  icon={<Rewind className={BUTTON_ICON} />}
                  label={`${NUDGE_MS / 1000} s`}
                />
                <StageButton
                  tone="play"
                  disabled={!canControl}
                  onClick={togglePlay}
                  icon={playing ? <Pause className={BUTTON_ICON} /> : <Play className={BUTTON_ICON} />}
                  label={playing ? 'Pause' : 'Play'}
                  className="grow-[1.6]"
                />
                <StageButton
                  tone="idle"
                  disabled={!canControl || media?.state === 'stopped'}
                  onClick={() => runPlayback(() => nudgeMedia(NUDGE_MS))}
                  icon={<FastForward className={BUTTON_ICON} />}
                  label={`${NUDGE_MS / 1000} s`}
                />
                <StageButton
                  tone={armed === 'next' ? 'armed' : 'idle'}
                  disabled={!canControl || songIndex >= cues.length - 1}
                  onClick={() => confirm('next', () => jumpTo(songIndex + 1))}
                  icon={<SkipForward className={BUTTON_ICON} />}
                  label={armed === 'next' ? 'Confirm' : 'Next'}
                />
                <StageButton
                  tone={armed === 'stop' ? 'armed' : 'danger'}
                  disabled={!canControl || media?.state === 'stopped'}
                  onClick={() => confirm('stop', () => runPlayback(() => mediaAction('stop')))}
                  icon={<Square className={BUTTON_ICON} />}
                  label={armed === 'stop' ? 'Confirm' : 'Stop'}
                />
              </div>
            </>
          )}

          {(problem || armed) && (
            <p className={`m-0 shrink-0 text-center text-[13px] ${problem ? 'text-red-400' : 'text-amber-300'}`}>
              {problem ?? 'Click again to confirm. It changes the show live.'}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
