/** One song in a cue sheet: where it starts in the show video. */
export interface Cue {
  /** 1-based position in the cue sheet; also the `#n` shown in the queue strip. */
  trackNumber: number;
  /** Offset into the show video at which this song starts. */
  startMs: number;
  title: string;
  artist: string;
  album: string;
  /** Artwork URL pasted in /cue/control, or null for the placeholder art. */
  artUrl: string | null;
  /** OBS scene to switch to when this song starts, or null to leave the scene alone. */
  scene: string | null;
  /**
   * A gap with no song (MC talk, intermission): while the video is in it, Now Playing is
   * hidden, and it never appears in Up Next or the Queue Strip. `title` is an optional
   * label for the control panel only.
   */
  blank: boolean;
}

/**
 * The show the cue-mode overlays follow. Stored in OBS itself (obs-websocket persistent
 * data), so the control panel and the overlays share it without any server of ours.
 */
export interface CueShow {
  name: string;
  /** Name of the OBS Media Source / VLC Video Source playing the show video. */
  sourceName: string;
  cues: Cue[];
}
