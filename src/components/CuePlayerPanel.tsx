import { AudioLines, FolderOpen, KeyRound, LoaderCircle, TriangleAlert, Volume2 } from 'lucide-react';
import { SAMPLE_RATES, type SampleRate } from '../lib/audioEngine';
import type { MusicFolder } from '../hooks/useMusicFolder';
import type { PlaylistPlayer } from '../hooks/usePlaylistPlayer';
import { FIELD, GHOST_BUTTON, PANEL, PRIMARY_BUTTON, SectionLabel } from './cuePanelUi';

function formatRate(rate: number): string {
  return `${Number((rate / 1000).toFixed(1))} kHz`;
}

/** The music folder playlist files are read from: its name, and buttons to pick it or allow access. */
export function MusicFolderPicker({ folder }: { readonly folder: MusicFolder }) {
  if (!folder.supported) {
    return (
      <p className="m-0 flex items-center gap-1.5 text-xs text-amber-300">
        <TriangleAlert size={14} />
        This browser can&apos;t open a music folder. Use Chrome or Edge for the control panel.
      </p>
    );
  }
  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="flex min-w-0 items-center gap-1.5 text-[13px] text-[#aaa]">
          <FolderOpen size={14} className="shrink-0" />
          {folder.name ? (
            <>
              Music folder: <span className="truncate text-white">{folder.name}</span>
            </>
          ) : (
            'No music folder yet'
          )}
        </span>
        <button type="button" disabled={folder.busy} onClick={() => void folder.pick()} className={GHOST_BUTTON}>
          <FolderOpen size={14} />
          {folder.name ? 'Change' : 'Choose music folder'}
        </button>
        {folder.needsAccess && (
          <button type="button" disabled={folder.busy} onClick={() => void folder.grant()} className={PRIMARY_BUTTON}>
            {folder.busy ? <LoaderCircle size={14} className="animate-spin" /> : <KeyRound size={14} />}
            {folder.busy ? 'Waiting for the browser…' : 'Allow access'}
          </button>
        )}
      </div>
      <p className="mt-1 mb-0 text-[11px] text-[#666]">
        The folder your song files are in. Song paths are looked up inside it, so subfolders work too.
      </p>
      {folder.error && <p className="mt-1 mb-0 text-xs text-red-400">{folder.error}</p>}
    </div>
  );
}

/**
 * The streamer's in-browser player for playlist shows: switches this tab's audio on,
 * picks the music folder, and sets the volume and sample rate.
 */
export function CuePlayerPanel({ player }: { readonly player: PlaylistPlayer }) {
  const { driving, otherDriving, armed, missingFiles } = player;
  let status: { text: string; color: string };
  if (driving) status = { text: 'This tab plays the audio', color: 'text-green-400' };
  else if (otherDriving) status = { text: 'Another control panel plays the audio', color: 'text-amber-300' };
  else if (armed) status = { text: 'Audio is on, waiting to take over', color: 'text-[#aaa]' };
  else status = { text: 'Audio is off in this tab', color: 'text-[#aaa]' };

  return (
    <section className={PANEL}>
      <SectionLabel>Player</SectionLabel>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <p className={`m-0 flex items-center gap-1.5 text-[13px] font-semibold ${status.color}`}>
          <AudioLines size={15} />
          {status.text}
        </p>
        {!driving && (
          <button type="button" onClick={() => void player.arm()} className={PRIMARY_BUTTON}>
            <Volume2 size={14} />
            Play audio here
          </button>
        )}
      </div>
      <p className="m-0 mb-3 text-xs text-[#888]">
        The songs play in this browser tab. In OBS, add an Application Audio Capture source (on a Mac, macOS Audio
        Capture) for this browser. Keep the tab open, and use a browser only for the show, so other tabs&apos; sound
        stays off stream. Muting the tab mutes the stream too.
        {otherDriving && ' Play audio here moves the audio to this tab; the other panel fades out.'}
      </p>

      <div className="mb-3">
        <MusicFolderPicker folder={player.folder} />
      </div>
      {missingFiles.length > 0 && (
        <p className="m-0 mb-3 flex items-start gap-1.5 text-xs text-amber-300">
          <TriangleAlert size={14} className="mt-px shrink-0" />
          {missingFiles.length === 1
            ? `${missingFiles[0]} isn't in the music folder.`
            : `${missingFiles.length} songs aren't in the music folder, e.g. ${missingFiles[0]}.`}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <label className="flex items-center gap-2 text-xs text-[#aaa]">
          <Volume2 size={14} />
          Volume
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={player.volume}
            onChange={(e) => player.setVolume(Number(e.target.value))}
            aria-label="Player volume"
            className="w-32 accent-green-500"
          />
          <span className="w-9 font-mono text-[#888]">{Math.round(player.volume * 100)}%</span>
        </label>
        <label className="flex items-center gap-2 text-xs text-[#aaa]">
          Sample rate
          <select
            value={player.sampleRate}
            onChange={(e) => player.setSampleRate(Number(e.target.value) as SampleRate)}
            aria-label="Player sample rate"
            className={`${FIELD} py-1 text-xs`}
          >
            {SAMPLE_RATES.map((rate) => (
              <option key={rate} value={rate}>
                {formatRate(rate)}
              </option>
            ))}
          </select>
        </label>
        {player.actualSampleRate !== null && (
          <span className={`text-xs ${player.actualSampleRate === player.sampleRate ? 'text-[#888]' : 'text-amber-300'}`}>
            Running at {formatRate(player.actualSampleRate)}
          </span>
        )}
      </div>
      <p className="mt-1 mb-0 text-[11px] text-[#666]">
        Match OBS (Settings → Audio → Sample Rate), so OBS doesn&apos;t have to convert. Changing it mid-song
        restarts the audio at the same spot.
      </p>
    </section>
  );
}
