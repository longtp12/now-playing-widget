import { useRef } from 'react';
import { Music } from 'lucide-react';
import { MarqueeText } from './TrackInfo';
import { useNeonFlicker } from '../hooks/useNeonFlicker';
import type { RgbColor } from '../hooks/useDominantColor';
import type { NowPlayingTrack } from '../hooks/useLastFmNowPlaying';

const FONT_URL = 'https://fonts.googleapis.com/css2?family=Jost:wght@400;500&display=swap';

/** No cover, or one whose colour can't be read. */
const DEFAULT_NEON = '#ff8fc4';
/** Black-and-white covers. */
const WHITE_NEON = '#ffffff';
/** Below this channel spread (0–255) a cover is effectively black and white. */
const MIN_CHROMA = 45;

/** The tube centre line. Inset by half the 4px stroke so the tube is the card's border. */
const TUBE_PATH = 'M2 2H378V150H2Z';
/** A dashed path gets no corner join where it starts and ends; the square cap fills that corner. */
const TUBE = {
  d: TUBE_PATH,
  pathLength: 100,
  strokeDasharray: '100 100',
  strokeLinecap: 'square',
} as const;
const TRACE = 'animate-neon-trace motion-reduce:animate-none';

/**
 * Keeps the cover's hue but lifts it to a tube-bright tint, so dark covers still glow and
 * the artist name stays readable. Black-and-white covers get a white tube, missing ones pink.
 */
function toNeon(color: RgbColor | null): string {
  if (!color) return DEFAULT_NEON;
  const [r, g, b] = color;
  const max = Math.max(r, g, b);
  const chroma = max - Math.min(r, g, b);
  if (chroma < MIN_CHROMA) return WHITE_NEON;

  const sector =
    max === r ? ((g - b) / chroma + 6) % 6 : max === g ? (b - r) / chroma + 2 : (r - g) / chroma + 4;
  return `hsl(${Math.round(sector * 60)} 100% 77%)`;
}

/** The lit tube. Keyed by trackId in the card, so it strikes again for every new song. */
function NeonTube({ isPlaying }: { isPlaying: boolean }) {
  const tube = useRef<SVGGElement>(null);
  const halo = useRef<SVGGElement>(null);
  const core = useRef<SVGGElement>(null);
  useNeonFlicker({ tube, halo, core }, isPlaying);

  return (
    <g className="animate-neon-strike stroke-(--neon) transition-[stroke] duration-500 motion-reduce:animate-none">
      <g ref={tube}>
        {/* The wide halo inherits its stroke width from this group, which useNeonFlicker animates */}
        <g ref={halo} strokeWidth={isPlaying ? 8 : 4} className={isPlaying ? 'opacity-60' : 'opacity-[0.12]'}>
          <path {...TUBE} strokeOpacity={0.6} className={`${TRACE} blur-[7px]`} />
          <path {...TUBE} strokeWidth={5} className={`${TRACE} blur-[3px]`} />
        </g>
        <g ref={core} className={`drop-shadow-[0_0_3px_var(--neon)] ${isPlaying ? '' : 'opacity-[0.68]'}`}>
          <path {...TUBE} strokeWidth={4} className={TRACE} />
          <path {...TUBE} strokeWidth={1.5} strokeOpacity={0.8} className={`${TRACE} stroke-white`} />
        </g>
      </g>
    </g>
  );
}

interface NeonNowPlayingCardProps {
  track: NowPlayingTrack | null;
  isLoading: boolean;
  error: string | null;
  emptyHint: string;
  showAlbum: boolean;
  dominantColor: RgbColor | null;
}

/**
 * `?style=neon`: a black card whose border is a pulsing neon tube.
 *
 * The tube and text are keyed by trackId, so each new song remounts them and the tube
 * traces itself around the card again. Its glow and blinks are timed in useNeonFlicker. It is steady while paused and dark with no track.
 * The glow reaches about 20px past the card; the page padding leaves room for it.
 */
export function NeonNowPlayingCard({
  track,
  isLoading,
  error,
  emptyHint,
  showAlbum,
  dominantColor,
}: NeonNowPlayingCardProps) {
  const isPlaying = track?.status === 'playing';
  const isLit = !isLoading && !error && track !== null;

  return (
    <div
      style={{ '--neon': toNeon(dominantColor) } as React.CSSProperties}
      className="relative h-[152px] w-[380px] shrink-0 bg-[rgba(9,7,11,0.9)] p-5 font-[Jost,sans-serif] text-white"
    >
      <link rel="stylesheet" href={FONT_URL} />

      <svg
        aria-hidden="true"
        viewBox="0 0 380 152"
        fill="none"
        className="pointer-events-none absolute inset-0 size-full overflow-visible"
      >
        <path d={TUBE_PATH} strokeWidth={4} className="stroke-white/[0.17]" />
        {isLit && <NeonTube key={track.trackId} isPlaying={isPlaying} />}
      </svg>

      {isLit ? (
        <div
          key={track.trackId}
          className="relative flex h-full animate-neon-rise items-center gap-5 motion-reduce:animate-none"
        >
          {track.artworkUrl ? (
            <img
              src={track.artworkUrl}
              alt="Album artwork"
              className="size-28 shrink-0 bg-[#1b1520] object-cover"
            />
          ) : (
            <div className="flex size-28 shrink-0 items-center justify-center bg-[#1b1520] text-(--neon)">
              <Music size={40} strokeWidth={1.5} />
            </div>
          )}
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <MarqueeText text={track.title} className="text-[25px] leading-[31px] font-medium tracking-[0.01em]" />
            <MarqueeText
              text={track.artist}
              className="text-base leading-[21px] text-(--neon) transition-colors duration-500"
            />
            {showAlbum && track.album && (
              <p className="mt-[3px] line-clamp-2 text-[13px] leading-[17px] text-[#b9b0ba]">{track.album}</p>
            )}
          </div>
        </div>
      ) : (
        !isLoading && (
          <div className="relative flex h-full flex-col items-center justify-center gap-1 text-center">
            <p className="text-lg font-medium text-white/70">{error ? "Can't connect" : 'Nothing playing'}</p>
            <p className="line-clamp-2 text-[13px] text-[#b9b0ba]">{error ?? emptyHint}</p>
          </div>
        )
      )}
    </div>
  );
}
