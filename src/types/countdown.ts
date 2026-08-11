export type CountdownWidthMode = 'auto' | 'fixed' | 'manual';

export interface CountdownState {
  /** e.g. "Pre-Show". Defaults to "Pre-Show" at the DB level. */
  title: string;
  /** ISO timestamp — the moment the countdown hits zero. Null = no target set. */
  targetTime: string | null;
  backgroundUrl: string | null;
  /**
   * 'auto'   — shrinks to fit the wider of title/timer, capped at 300px, marquee on overflow.
   * 'fixed'  — always 300px wide, marquee on overflow.
   * 'manual' — explicit width (manualWidth) with the title wrapping across manualRows lines
   *            instead of marqueeing. The timer always stays on a single line.
   */
  widthMode: CountdownWidthMode;
  /** Pixel width used when widthMode is 'manual'. */
  manualWidth: number | null;
  /** Max title lines (wrapped, ellipsis-truncated beyond this) when widthMode is 'manual'. */
  manualRows: number | null;
}
