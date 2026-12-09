import { LoaderCircle } from 'lucide-react';
import { buildRoomSubtitlesUrl } from '../lib/cueRemote';
import { shownTracks, trackLabel } from '../lib/subtitles';
import type { Cue } from '../types/cue';
import type { CueSubtitles } from '../types/subtitles';
import { CopyField, PANEL, SectionLabel } from './cuePanelUi';

/**
 * A helper's panel: `/cue/subtitles` URLs for the helper's own OBS. Each overlay shows the
 * streamer's subtitles in step with the streamer's playback, through the invite room.
 */
export function GuestSubtitlesSection({
  roomId,
  subtitles,
  loading,
  cues,
}: {
  readonly roomId: string;
  readonly subtitles: CueSubtitles | null;
  /** The streamer has subtitles, but their lines are still on the way. */
  readonly loading: boolean;
  readonly cues: readonly Cue[] | undefined;
}) {
  const tracks = subtitles ? shownTracks(subtitles, cues) : [];
  return (
    <section className={PANEL}>
      <SectionLabel>Subtitles for your OBS</SectionLabel>
      {loading ? (
        <p className="m-0 flex items-center gap-2 text-[13px] text-[#888]">
          <LoaderCircle size={14} className="animate-spin" />
          Loading the subtitles from the streamer&apos;s panel…
        </p>
      ) : tracks.length === 0 ? (
        <p className="m-0 text-[13px] text-[#888]">
          The streamer hasn&apos;t added subtitles. Their overlay URLs show up here once they do.
        </p>
      ) : (
        <>
          <p className="mt-0 mb-3 text-xs text-[#888]">
            Add one as a Browser Source (1920 × 1080) in your OBS to show the streamer&apos;s subtitles, in step with
            their playback.
          </p>
          <div className="flex flex-col gap-3">
            {tracks.map((track) => (
              <div key={track.id}>
                <p className="m-0 mb-1 text-xs font-semibold text-[#ddd]">{trackLabel(track)}</p>
                <CopyField label={track.id} value={buildRoomSubtitlesUrl(window.location.origin, roomId, track.id)} />
              </div>
            ))}
          </div>
          <p className="mt-3 mb-0 text-xs text-[#888]">
            Timing comes over the internet, so lines can land a little early or late: add{' '}
            <code className="text-[#aaa]">&amp;offset=200</code> before the <code className="text-[#aaa]">#</code> to
            show them 200 ms later (negative for earlier). The URL holds your invite, so keep it private. It stops
            working when the invite expires.
          </p>
        </>
      )}
    </section>
  );
}
