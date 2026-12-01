/** One subtitle line on screen from `startMs` to `endMs` of the show video. */
export interface SubtitleEvent {
  startMs: number;
  endMs: number;
  /** Plain text; `\n` separates lines. */
  text: string;
  /** ASS style name, or '' for SRT / WebVTT. */
  style: string;
  /** The file placed it at the top of the screen (ASS alignment 7–9 or `{\an8}`). */
  top: boolean;
}

export interface SubtitleTrack {
  /** Short, unique, URL-safe id, used as `?track=` on the overlay (e.g. `en`, `zh-hans`). */
  id: string;
  /** Language code as the file gave it (BCP 47 or ISO 639-2), or ''. */
  language: string;
  /** Track title from the file, e.g. "English [JPN BD]". */
  name: string;
  events: SubtitleEvent[];
}

/**
 * The subtitles the `/cue/subtitles` overlay shows. Stored in OBS (obs-websocket persistent
 * data) next to the cue show, so the panel and every overlay share it without a server.
 */
export interface CueSubtitles {
  /** The file they were read from, for the panel. */
  fileName: string;
  /** Shifts every line: positive shows lines later, negative earlier. */
  offsetMs: number;
  /** Video shows. Empty for playlist subtitles, which keep their lines in `songs`. */
  tracks: SubtitleTrack[];
  /**
   * Playlist shows: one entry per song file that has a subtitle file of the same name next
   * to it. Times are from the start of that song; the overlay places them on the playlist's
   * timeline from the show's cues (`playlistSubtitleTrack`), so reordering keeps them in step.
   */
  songs?: SongSubtitles[];
  /** Playlist shows: song paths whose subtitle file was removed, so it isn't loaded again by itself. */
  ignored?: string[];
  /** Per track id: ASS style names not to show (e.g. on-screen sign translations). */
  hiddenStyles: Record<string, string[]>;
  /** Overlay look, set in /cue/control. Missing means the defaults. */
  style?: SubtitleStyle;
}

/** One playlist song's subtitles, read from the subtitle file next to its audio file. */
export interface SongSubtitles {
  /** The song's `Cue.file.path`. */
  path: string;
  /** The subtitle file's name, for the panel. */
  fileName: string;
  /** From the start of the song file. */
  events: SubtitleEvent[];
}

export type SubtitlePosition = 'bottom' | 'top';
export type SubtitleLook = 'outline' | 'box';

/** How the `/cue/subtitles` overlay draws lines. Sizes are in 1920×1080 browser-source pixels. */
export interface SubtitleStyle {
  position: SubtitlePosition;
  look: SubtitleLook;
  sizePx: number;
  /** Text color, `#rrggbb`. */
  color: string;
  fontWeight: number;
  /** Widest a line may get before it wraps, as % of the screen width. */
  maxWidthPct: number;
  /** Distance from the top / bottom edge, as % of the screen height. */
  marginPct: number;
  lineHeight: number;
  /** Space between two lines on screen at once, in em. */
  lineGapEm: number;
  letterSpacingEm: number;
  /** Outline look: stroke width as a fraction of the text size. */
  outlineWidth: number;
  /** Box look: opacity of the dark box, 0–1. */
  boxOpacity: number;
}
