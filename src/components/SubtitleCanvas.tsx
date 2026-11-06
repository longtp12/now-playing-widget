import type { CSSProperties } from 'react';
import { subtitleEventKey } from '../lib/subtitles';
import type { SubtitleEvent, SubtitlePosition, SubtitleStyle } from '../types/subtitles';

// Text look: a black outline drawn behind the fill, or a dark box. Everything scales with the
// CSS variables set from the style below.
const LINE_TEXT = 'text-[color:var(--sub-color)] [font-weight:var(--sub-weight)] tracking-[var(--sub-ls)]';
const OUTLINE_TEXT = `${LINE_TEXT} [paint-order:stroke_fill] [-webkit-text-stroke:calc(var(--sub-size)*var(--sub-stroke))_#000] drop-shadow-[0_2px_6px_rgba(0,0,0,0.6)]`;
const BOX_TEXT = `${LINE_TEXT} rounded-[0.2em] bg-[rgb(0_0_0/var(--sub-box-a))] px-[0.4em] py-[0.08em] [box-decoration-break:clone]`;

const SLOT_POSITION: Record<SubtitlePosition, string> = {
  bottom: 'bottom-[var(--sub-margin)] justify-end',
  top: 'top-[var(--sub-margin)] justify-start',
};

function SubtitleSlot({
  events,
  position,
  box,
}: {
  readonly events: SubtitleEvent[];
  readonly position: SubtitlePosition;
  readonly box: boolean;
}) {
  return (
    <div className={`absolute inset-x-0 flex flex-col items-center gap-[var(--sub-gap)] ${SLOT_POSITION[position]}`}>
      {/* Fade in only: a line leaves the moment it ends, without waiting on an exit animation. */}
      {events.map((e) => (
        <div
          key={subtitleEventKey(e)}
          className="max-w-[var(--sub-max-w)] text-center leading-[var(--sub-lh)] whitespace-pre-line transition-opacity duration-100 starting:opacity-0"
        >
          <span className={box ? BOX_TEXT : OUTLINE_TEXT}>{e.text}</span>
        </div>
      ))}
    </div>
  );
}

/**
 * The subtitle lines as the `/cue/subtitles` overlay draws them, filling the positioned parent.
 * Sizes are in browser-source pixels, so a preview renders this at 1920×1080 and scales it.
 */
export function SubtitleCanvas({ events, style }: { readonly events: SubtitleEvent[]; readonly style: SubtitleStyle }) {
  // Lines the file places at the top go to the opposite edge from the chosen position.
  const flip = style.position === 'top';
  const top = events.filter((e) => e.top !== flip);
  const bottom = events.filter((e) => e.top === flip);
  const box = style.look === 'box';
  const vars = {
    '--sub-size': `${style.sizePx}px`,
    '--sub-color': style.color,
    '--sub-weight': style.fontWeight,
    '--sub-max-w': `${style.maxWidthPct}%`,
    '--sub-margin': `${style.marginPct}%`,
    '--sub-lh': style.lineHeight,
    '--sub-gap': `${style.lineGapEm}em`,
    '--sub-ls': `${style.letterSpacingEm}em`,
    '--sub-stroke': style.outlineWidth,
    '--sub-box-a': style.boxOpacity,
  } as CSSProperties;
  return (
    <div className="absolute inset-0 overflow-hidden text-[length:var(--sub-size)]" style={vars}>
      <SubtitleSlot events={top} position="top" box={box} />
      <SubtitleSlot events={bottom} position="bottom" box={box} />
    </div>
  );
}
