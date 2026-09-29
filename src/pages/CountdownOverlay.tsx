import { useEffect, useState, type CSSProperties } from 'react';
import { AnimatePresence } from 'framer-motion';
import { NoThumbnailCard } from '../components/NoThumbnailCard';
import { MarqueeText } from '../components/TrackInfo';
import { useCountdownStore } from '../hooks/useCountdownStore';

/** Formats remaining milliseconds as HH:MM:SS, or DD:HH:MM:SS past 24h. */
function formatRemaining(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return days > 0
    ? `${pad(days)}:${pad(hours)}:${pad(minutes)}:${pad(seconds)}`
    : `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
}

const TITLE = 'text-[13px] leading-[1.3] font-bold text-white/[0.92]';

export function CountdownOverlay() {
  const { countdown } = useCountdownStore();
  const [now, setNow] = useState(() => Date.now());

  const targetMs = countdown.targetTime ? new Date(countdown.targetTime).getTime() : null;
  const remainingMs = targetMs !== null ? targetMs - now : null;
  const isComplete = remainingMs !== null && remainingMs <= 0;

  // Tick every second while a target is set and hasn't been reached yet.
  useEffect(() => {
    if (targetMs === null || isComplete) return;
    const interval = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(interval);
  }, [targetMs, isComplete]);

  // Re-sync `now` immediately whenever the target changes so the display
  // doesn't briefly show a stale countdown from the previous target.
  useEffect(() => {
    setNow(Date.now());
  }, [targetMs]);

  const display = targetMs === null ? null : formatRemaining(isComplete ? 0 : (remainingMs as number));
  const isLongFormat = display !== null && display.length > 8; // DD:HH:MM:SS
  const timerFontSize = isLongFormat ? 'text-[17px]' : 'text-[20px]';

  const widthMode = countdown.widthMode ?? 'auto';
  const isManual = widthMode === 'manual';
  const rows = Math.max(1, countdown.manualRows ?? 2);

  const cardWidth: number | 'fit-content' =
    widthMode === 'auto' ? 'fit-content' : widthMode === 'manual' ? (countdown.manualWidth ?? 300) : 300;

  return (
    <>
      <style>{`html, body { background: transparent !important; margin: 0; width: fit-content; height: fit-content; }`}</style>
      <div className="inline-flex bg-transparent p-0">
        <AnimatePresence>
          <NoThumbnailCard key="countdown-card" backgroundUrl={countdown.backgroundUrl} width={cardWidth}>
            {/* alignItems: flex-start avoids the same stretch-vs-fit-content collapse that
                NoThumbnailCard guards against at its own level (see its comment) — this is a
                second, nested flex column, so it needs the same guard independently. */}
            <div className="flex flex-col items-start gap-1">
              {/* Title */}
              {isManual ? (
                <div
                  style={{ '--rows': rows } as CSSProperties}
                  className={`${TITLE} line-clamp-(--rows) [word-break:break-word]`}
                >
                  {countdown.title || 'Pre-Show'}
                </div>
              ) : (
                <MarqueeText
                  text={countdown.title || 'Pre-Show'}
                  className={`${TITLE} w-auto max-w-[268px]`}
                />
              )}

              {/* Timer / TBD placeholder — static text, no per-tick animation */}
              <div className={`flex items-center ${isLongFormat ? 'h-[22px]' : 'h-6'}`}>
                {display === null ? (
                  <span className="text-xs font-medium whitespace-nowrap text-white/45 italic">
                    Time TBD
                  </span>
                ) : (
                  <span
                    className={`${timerFontSize} font-mono font-bold tracking-[0.02em] whitespace-nowrap text-white/90 tabular-nums`}
                  >
                    {display}
                  </span>
                )}
              </div>
            </div>
          </NoThumbnailCard>
        </AnimatePresence>
      </div>
    </>
  );
}
