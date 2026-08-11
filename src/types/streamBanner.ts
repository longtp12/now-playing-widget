export type StreamBannerWidthMode = 'auto' | 'fixed' | 'manual';

export interface StreamBannerState {
  /** Null/empty = default "LIVE" mode. */
  streamName: string | null;
  backgroundUrl: string | null;
  /**
   * 'auto'   — shrinks to fit the text, capped at 300px, single line + marquee on overflow.
   * 'fixed'  — always 300px wide, single line + marquee on overflow.
   * 'manual' — explicit width (manualWidth) with text wrapping across manualRows lines
   *            instead of marqueeing.
   */
  widthMode: StreamBannerWidthMode;
  /** Pixel width used when widthMode is 'manual'. */
  manualWidth: number | null;
  /** Max text lines (wrapped, ellipsis-truncated beyond this) when widthMode is 'manual'. */
  manualRows: number | null;
}
