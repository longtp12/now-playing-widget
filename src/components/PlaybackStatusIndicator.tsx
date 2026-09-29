import { motion } from 'framer-motion';
import type { PlaybackStatus } from '../hooks/useLastFmNowPlaying';
import type { RgbColor } from '../hooks/useDominantColor';

interface PlaybackStatusIndicatorProps {
  status: PlaybackStatus;
  dominantColor: RgbColor | null;
}

/**
 * Compact visual indicator for the three possible playback states:
 * - playing: four animated bars that bounce at different heights/speeds
 * - paused:  two static bars at half height
 * - offline: crossed-out wifi icon
 */
export function PlaybackStatusIndicator({ status, dominantColor }: PlaybackStatusIndicatorProps) {
  const barColor = dominantColor
    ? `rgba(${dominantColor[0]}, ${dominantColor[1]}, ${dominantColor[2]}, 0.9)`
    : 'rgba(96,165,250,0.9)';

  if (status === 'playing') {
    const delays = [0, 0.25, 0.1, 0.35];
    return (
      <div className="flex h-[18px] items-end gap-0.5">
        {delays.map((delay, i) => (
          <motion.div
            key={i}
            className="w-[3px] rounded-[2px]"
            style={{ background: barColor }}
            animate={{ height: ['5px', '16px', '7px', '13px', '5px'] }}
            transition={{
              duration: 1.1,
              repeat: Infinity,
              delay,
              ease: 'easeInOut',
            }}
          />
        ))}
      </div>
    );
  }

  if (status === 'paused') {
    const pauseColor = dominantColor
      ? `rgba(${dominantColor[0]}, ${dominantColor[1]}, ${dominantColor[2]}, 0.45)`
      : 'rgba(96,165,250,0.45)';
    return (
      <div className="flex items-center gap-0.5">
        <div className="h-3.5 w-[3px] rounded-[2px]" style={{ background: pauseColor }} />
        <div className="h-3.5 w-[3px] rounded-[2px]" style={{ background: pauseColor }} />
      </div>
    );
  }

  // offline
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="rgba(100,116,139,0.8)"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <line x1="1" y1="1" x2="23" y2="23" />
      <path d="M16.72 11.06A10.94 10.94 0 0 1 19 12.55" />
      <path d="M5 12.55a10.94 10.94 0 0 1 5.17-2.39" />
      <path d="M10.71 5.05A16 16 0 0 1 22.56 9" />
      <path d="M1.42 9a15.91 15.91 0 0 1 4.7-2.88" />
      <path d="M8.53 16.11a6 6 0 0 1 6.95 0" />
      <line x1="12" y1="20" x2="12.01" y2="20" />
    </svg>
  );
}
