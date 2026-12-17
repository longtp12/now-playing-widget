/**
 * A tone change partway through a song: a new patch, a new scene, or both. A patch change
 * with no scene lands on whatever scene the patch opens with. A patch load can drop the
 * sound for a moment; a scene change doesn't.
 */
export interface AmperoChange {
  /** Time from the start of the song. */
  atMs: number;
  /** 0–299: the patch to load. Missing: stay on the patch. */
  patch?: number;
  /** 0–4 (Scene 1–5 on the pedal). Missing: no scene change (after a patch change, the patch's own). */
  scene?: number;
}

/**
 * The Hotone Ampero II Stage tone for one song: the patch to load when it starts, the scene
 * to start on, and (in cue mode) scene changes during the song. Every part is optional: a
 * song without a patch keeps whatever patch the pedal is on.
 */
export interface AmperoTone {
  /** 0–299: A1-1 is 0, A60-5 is 299. */
  patch?: number;
  /** 0–4: the scene the song starts on. */
  scene?: number;
  /** Cue mode only: patch and scene changes during the song, sorted by time. */
  marks?: AmperoChange[];
}
