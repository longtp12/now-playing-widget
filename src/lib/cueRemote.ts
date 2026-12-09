import type { MediaAction, MediaInput, MediaStatus } from '../hooks/useObs';
import type { CueShow } from '../types/cue';
import type { CueSubtitles, SubtitleStyle } from '../types/subtitles';
import { currentCueIndex, formatCueTime } from './cueSheet';

/**
 * Remote helpers for cue mode. The streamer's /cue/control (the host, connected to OBS)
 * joins a Supabase Realtime broadcast channel named after a random room id. Helpers who
 * open the invite link join the same channel, see the host's state and send commands;
 * only the host talks to OBS.
 */

/** An invite. Stored in OBS persistent data so the OBS dock and a browser tab share it. */
export interface CueRoom {
  roomId: string;
  /** Epoch ms after which the host ignores commands and leaves the channel. */
  expiresAt: number;
}

export interface CueActivity {
  by: string;
  text: string;
  at: number;
}

/**
 * The stored subtitles minus their lines, small enough to ride along with every state
 * message. The lines (a video's `tracks`, a playlist's `songs`) go out as a chunked transfer
 * (`ROOM_EVENTS.subtitles`, a `SubtitlesLines`) only when `tracksHash` changes, or when a
 * helper says hello. A playlist's ignore list stays with the streamer's panel.
 */
export type SubtitlesMeta = Omit<CueSubtitles, 'tracks' | 'songs' | 'ignored'> & { tracksHash: string };

/** What a `ROOM_EVENTS.subtitles` transfer carries. */
export interface SubtitlesLines {
  tracksHash: string;
  tracks: CueSubtitles['tracks'];
  /** Playlist shows only. */
  songs?: CueSubtitles['songs'];
}

/** What the host broadcasts: everything a helper's panel renders. */
export interface RemoteState {
  show: CueShow | null;
  showLoaded: boolean;
  media: MediaStatus | null;
  mediaError: string | null;
  scenes: string[];
  programScene: string | null;
  studioMode: boolean;
  autoScene: boolean;
  subtitles: SubtitlesMeta | null;
  activity: CueActivity | null;
  expiresAt: number;
  /** Host clock when sent; helpers re-base the media cursor against it. */
  sentAt: number;
}

export type RemoteCommandBody =
  | { type: 'mediaAction'; action: MediaAction }
  | { type: 'seek'; ms: number }
  | { type: 'nudge'; offsetMs: number }
  | { type: 'saveShow'; show: CueShow }
  | { type: 'setAutoScene'; on: boolean }
  /** Answers with the OBS Media Source / VLC Video Source inputs (`MediaInput[]`). */
  | { type: 'listInputs' }
  /** Replaces the subtitles with an upload sent first as `ROOM_EVENTS.upload` chunks; null removes them. */
  | { type: 'saveSubtitles'; uploadId: string | null }
  /** Changes the settings of the stored subtitles without re-sending their tracks. */
  | {
      type: 'updateSubtitles';
      offsetMs?: number;
      style?: SubtitleStyle;
      hiddenStyles?: Record<string, string[]>;
    };

/** What a command answers with: `MediaInput[]` for listInputs, nothing otherwise. */
export type RemoteResult = MediaInput[] | undefined;

export type RemoteCommand = RemoteCommandBody & {
  id: string;
  /** Display name of whoever sent it. */
  by: string;
};

export interface RemoteAck {
  id: string;
  error?: string;
  result?: RemoteResult;
}

export const ROOM_EVENTS = {
  state: 'state',
  command: 'command',
  ack: 'ack',
  /** A helper asking for the current state right away. */
  hello: 'hello',
  /** The room was revoked or expired. */
  closed: 'closed',
  /** Host → helpers: a chunk of the subtitle tracks, as a `SubtitlesTransfer`. */
  subtitles: 'subtitles',
  /** Helper → host: a chunk of subtitles to store, picked up by a `saveSubtitles` command. */
  upload: 'upload',
} as const;

export const ROOM_DURATIONS_HOURS = [6, 12, 24] as const;

/** How often the host re-sends its state, so a quiet show still looks alive. */
export const HEARTBEAT_MS = 5_000;
/** A helper calls the host offline after this long with no presence and no state. */
export const HOST_TIMEOUT_MS = 15_000;
/** How long a helper waits for the host to answer a command. */
export const COMMAND_TIMEOUT_MS = 10_000;
/** Largest nudge a helper may send, either way. */
export const MAX_NUDGE_MS = 60_000;
export const MAX_REMOTE_CUES = 500;
export const MAX_REMOTE_SUBTITLE_TRACKS = 20;
export const MAX_REMOTE_SUBTITLE_EVENTS = 100_000;
/** Largest subtitle offset a helper may set, either way. */
export const MAX_SUBTITLE_OFFSET_MS = 10 * 60_000;
/** How long the host waits for an upload's last chunk after its `saveSubtitles` command. */
export const UPLOAD_WAIT_MS = 5_000;

export function channelName(roomId: string): string {
  return `cue-room:${roomId}`;
}

/** 128 random bits, base64url: unguessable, so the channel name itself is the capability. */
export function newRoomId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function newClientId(): string {
  return newRoomId().slice(0, 12);
}

/**
 * `/cue/subtitles` for a helper's own OBS: shows the streamer's subtitles, following the
 * streamer's playback through the room. Needs no OBS connection of its own.
 */
export function buildRoomSubtitlesUrl(origin: string, roomId: string, trackId: string): string {
  return `${origin}/cue/subtitles?track=${encodeURIComponent(trackId)}#room=${roomId}`;
}

/** `#room=…` from an invite link, or null on the streamer's own panel. */
export function readRoomFromHash(hash: string = window.location.hash): string | null {
  const room = new URLSearchParams(hash.replace(/^#/, '')).get('room');
  return room && /^[\w-]{16,64}$/.test(room) ? room : null;
}

export function buildInviteUrl(origin: string, roomId: string): string {
  return `${origin}/cue/control#room=${roomId}`;
}

export function toCueRoom(value: unknown): CueRoom | null {
  if (typeof value !== 'object' || value === null) return null;
  const { roomId, expiresAt } = value as Record<string, unknown>;
  return typeof roomId === 'string' && typeof expiresAt === 'number' ? { roomId, expiresAt } : null;
}

const MEDIA_ACTION_LABELS: Record<MediaAction, string> = {
  play: 'Play',
  pause: 'Pause',
  stop: 'Stop',
  restart: 'Restart video',
};

export function isMediaAction(value: unknown): value is MediaAction {
  return typeof value === 'string' && value in MEDIA_ACTION_LABELS;
}

/** One line for the activity log, e.g. "Jump to song 4 · Liar". Null for reads, which aren't logged. */
export function describeCommand(cmd: RemoteCommandBody, show: CueShow | null): string | null {
  switch (cmd.type) {
    case 'mediaAction':
      return MEDIA_ACTION_LABELS[cmd.action];
    case 'seek': {
      // A jump lands on the cue or up to the lead-in before it; either way this finds the song.
      const cues = show?.cues ?? [];
      const index = currentCueIndex(cues, cmd.ms + 2_500);
      return index >= 0 ? `Jump to song ${index + 1} · ${cues[index].title}` : `Jump to ${formatCueTime(cmd.ms)}`;
    }
    case 'nudge':
      return `${cmd.offsetMs < 0 ? 'Back' : 'Forward'} ${Math.round(Math.abs(cmd.offsetMs) / 1000)} s`;
    case 'saveShow':
      return cmd.show.kind === 'playlist' ? 'Saved the playlist' : 'Saved the cue sheet';
    case 'setAutoScene':
      return cmd.on ? 'Turned scene switching on' : 'Turned scene switching off';
    case 'listInputs':
      return null;
    case 'saveSubtitles':
      return cmd.uploadId ? 'Saved the subtitles' : 'Removed the subtitles';
    case 'updateSubtitles':
      return 'Changed the subtitle settings';
  }
}
