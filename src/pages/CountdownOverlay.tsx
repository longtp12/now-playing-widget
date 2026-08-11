import { useEffect, useState } from 'react';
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

const titleStyleBase = {
  color: 'rgba(255,255,255,0.92)',
  fontSize: 13,
  fontWeight: 700,
  lineHeight: 1.3,
  fontFamily: 'system-ui, -apple-system, sans-serif',
} as const;

const timerFontFamily = 'ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace';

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
  const timerFontSize = isLongFormat ? 17 : 20;

  const widthMode = countdown.widthMode ?? 'auto';
  const isManual = widthMode === 'manual';
  const rows = Math.max(1, countdown.manualRows ?? 2);

  const cardWidth: number | 'fit-content' =
    widthMode === 'auto' ? 'fit-content' : widthMode === 'manual' ? (countdown.manualWidth ?? 300) : 300;

  return (
    <>
      <style>{`html, body { background: transparent !important; margin: 0; }`}</style>
      <div
        style={{
          minHeight: '100vh',
          display: 'flex',
          alignItems: 'flex-start',
          justifyContent: 'flex-start',
          padding: 0,
          background: 'transparent',
        }}
      >
        <AnimatePresence>
          <NoThumbnailCard key="countdown-card" backgroundUrl={countdown.backgroundUrl} width={cardWidth}>
            {/* alignItems: flex-start avoids the same stretch-vs-fit-content collapse that
                NoThumbnailCard guards against at its own level (see its comment) — this is a
                second, nested flex column, so it needs the same guard independently. */}
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 4 }}>
              {/* Title */}
              {isManual ? (
                <div
                  style={{
                    ...titleStyleBase,
                    display: '-webkit-box',
                    WebkitLineClamp: rows,
                    WebkitBoxOrient: 'vertical',
                    overflow: 'hidden',
                    wordBreak: 'break-word',
                  }}
                >
                  {countdown.title || 'Pre-Show'}
                </div>
              ) : (
                <MarqueeText
                  text={countdown.title || 'Pre-Show'}
                  style={{ width: 'auto', maxWidth: 268, ...titleStyleBase }}
                />
              )}

              {/* Timer / TBD placeholder — static text, no per-tick animation */}
              <div style={{ height: isLongFormat ? 22 : 24, display: 'flex', alignItems: 'center' }}>
                {display === null ? (
                  <span
                    style={{
                      color: 'rgba(255,255,255,0.45)',
                      fontSize: 12,
                      fontWeight: 500,
                      fontStyle: 'italic',
                      fontFamily: 'system-ui, -apple-system, sans-serif',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    Time TBD
                  </span>
                ) : (
                  <span
                    style={{
                      color: 'rgba(255,255,255,0.90)',
                      fontSize: timerFontSize,
                      fontWeight: 700,
                      letterSpacing: '0.02em',
                      fontVariantNumeric: 'tabular-nums',
                      fontFamily: timerFontFamily,
                      whiteSpace: 'nowrap',
                    }}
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
