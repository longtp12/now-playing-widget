import type { AmperoTone } from './ampero';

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
  /**
   * Playlist shows only: the song file the control panel plays for this cue. `startMs` is
   * then derived from the order and the durations (`withPlaylistTimes`), never set by hand.
   */
  file?: CueFile;
  /** Playlist shows: how this song leads into the next one. Ignored on the last cue. */
  next?: CueTransition;
  /**
   * Playlist blanks with no file: how long the silence lasts before the next song starts
   * by itself. Missing: the blank waits for Play.
   */
  breakMs?: number;
  /**
   * Playlist cues with a file: this song's own fader, 0–1 like the master volume, which it
   * replaces (the master doesn't scale it). Missing: the song follows the master volume.
   */
  volume?: number;
  /** The Hotone Ampero tone for this song: patch, start scene, scene changes during it. */
  ampero?: AmperoTone;
}

/**
 * How a playlist song leads into the next: `crossfade` blends the two over `ms`, `cold`
 * starts the next right at the end, `gap` waits `ms` of silence first, and `hold` waits
 * for Play (a mid-set break), then counts down `ms` of lead-in before the next song starts
 * (0: it starts right away). `ms` is 0 for cold.
 */
export type CueTransitionType = 'crossfade' | 'cold' | 'gap' | 'hold';

export interface CueTransition {
  type: CueTransitionType;
  ms: number;
}

/** One song file in a playlist show. */
export interface CueFile {
  /**
   * Where the file is in the music folder the streamer picked, e.g. `Set 1/01 Intro.mp3`.
   * Playlists saved before in-browser playback hold full paths; those are matched by
   * their trailing folders and file name.
   */
  path: string;
  durationMs: number;
}

/**
 * `video`: one show video, cues are start times in it. `playlist`: one file per cue, played
 * one after another by the control panel in the browser, as if they were one long video.
 */
export type CueShowKind = 'video' | 'playlist';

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
  /** Name of the OBS Media Source / VLC Video Source playing the show video. Unused by playlists. */
  sourceName: string;
  cues: Cue[];
  /** Lineup columns, in order. */
  players: CuePlayer[];
  /** Missing on shows stored before playlists existed, which are all `video`. */
  kind?: CueShowKind;
  /** Playlist shows: the name of the music folder the file paths are in (for display). */
  folder?: string;
}
