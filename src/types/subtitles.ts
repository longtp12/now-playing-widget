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
  tracks: SubtitleTrack[];
  /** Per track id: ASS style names not to show (e.g. on-screen sign translations). */
  hiddenStyles: Record<string, string[]>;
}
