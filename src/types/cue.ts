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
  /**
   * Each player's role in this cue (player id → role, e.g. "Lead vocal"). A player with no
   * entry has no role set. Control panel only; the overlays don't show it.
   */
  roles: Record<string, string>;
}

/** A band member with a column in the cue sheet's lineup. */
export interface CuePlayer {
  /** Stable id (`p1`, `p2`, …) that `Cue.roles` points at, so a rename keeps the roles. */
  id: string;
  name: string;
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
  /** Lineup columns, in order. */
  players: CuePlayer[];
}
