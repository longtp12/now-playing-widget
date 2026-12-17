import { useRef, useState } from "react";
import { Volume2, VolumeX } from "lucide-react";
import {
  PreviewVolumeContext,
  usePreviewVolumeState,
} from "../hooks/usePreviewVolume";
import { AmperoContext, useAmpero } from "../hooks/useAmpero";
import { useObs } from "../hooks/useObs";
import { useSetlistSongs } from "../hooks/useSetlistSongs";
import { useMusicFolder } from "../hooks/useMusicFolder";
import { MusicFolderPicker } from "../components/CuePlayerPanel";
import { readFromFolder } from "../lib/musicFolder";
import { AmperoPanel } from "../components/AmperoPanel";
import { AmperoToneField } from "../components/AmperoToneField";
import { PANEL, SectionLabel } from "../components/cuePanelUi";
import { formatCueTime, isPlaylistShow } from "../lib/cueSheet";
import { loadConnection } from "../lib/cuePrefs";
import type { AmperoTone } from "../types/ampero";
import type { Cue, CueShow } from "../types/cue";

type Source = "cue" | "upnext";

const TAB =
  "cursor-pointer rounded-md border px-3 py-1.5 text-[13px] font-semibold";
const TAB_ON = `${TAB} border-white/25 bg-white/10 text-white`;
const TAB_OFF = `${TAB} border-transparent bg-transparent text-[#888] hover:text-white`;
const SONG_ROW = "rounded-md border border-[#2a2a2a] bg-[#1e1e1e] px-3 py-2.5";

const TAB_KEY = "ampero.tab";

function loadTab(): Source {
  try {
    return localStorage.getItem(TAB_KEY) === "upnext" ? "upnext" : "cue";
  } catch {
    return "cue";
  }
}

function SongTitle({
  title,
  artist,
  meta,
}: {
  readonly title: string;
  readonly artist: string;
  readonly meta?: string;
}) {
  return (
    <div className="min-w-0">
      <div className="truncate text-[13px] font-semibold text-white">
        {title || "Untitled"}
      </div>
      <div className="truncate text-xs text-[#888]">
        {artist}
        {meta && (
          <span className="text-[#666]">
            {artist ? " · " : ""}
            {meta}
          </span>
        )}
      </div>
    </div>
  );
}

/** One fader for every song preview on the page. */
function PreviewVolumeFader({
  volume,
  onChange,
}: {
  readonly volume: number;
  readonly onChange: (volume: number) => void;
}) {
  /** The level to go back to on unmute. */
  const lastLevelRef = useRef(volume > 0 ? volume : 0.8);
  function set(next: number) {
    if (next > 0) lastLevelRef.current = next;
    onChange(next);
  }
  return (
    <div
      className="flex items-center gap-2 text-xs text-[#aaa]"
      title="Volume of the song previews on this page"
    >
      <button
        type="button"
        onClick={() => set(volume > 0 ? 0 : lastLevelRef.current)}
        aria-label={volume > 0 ? "Mute the previews" : "Unmute the previews"}
        className="flex size-6 cursor-pointer items-center justify-center rounded-md border border-transparent bg-transparent text-[#aaa] hover:text-white"
      >
        {volume > 0 ? <Volume2 size={14} /> : <VolumeX size={14} />}
      </button>
      <span>Preview volume</span>
      <input
        type="range"
        min={0}
        max={1}
        step={0.01}
        value={volume}
        onChange={(e) => set(Number(e.target.value))}
        aria-label="Preview volume"
        className="w-32 cursor-pointer accent-sky-400"
      />
      <span className="w-9 font-mono text-[#888]">
        {Math.round(volume * 100)}%
      </span>
    </div>
  );
}

/** The cue show stored in OBS: one tone per song, with scene changes at times into it. */
function CueShowTones() {
  const [conn] = useState(loadConnection);
  const obs = useObs(conn);
  const [error, setError] = useState<string | null>(null);
  const show = obs.show;
  const playlist = isPlaylistShow(show);
  // Playlist songs can be played here, to place the scene changes on their waveform.
  const folder = useMusicFolder(playlist);
  const index = folder.index;
  const [previewVolume, setPreviewVolume] = usePreviewVolumeState();

  async function setTone(index: number, ampero: AmperoTone | undefined) {
    if (!show) return;
    setError(null);
    const cues = show.cues.map((c, i) => {
      if (i !== index) return c;
      const { ampero: _old, ...rest } = c;
      return ampero ? { ...rest, ampero } : rest;
    });
    const next: CueShow = { ...show, cues };
    try {
      await obs.saveShow(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Saving to OBS failed");
    }
  }

  if (obs.status !== "connected") {
    return (
      <p className="m-0 text-[13px] text-[#888]">
        {obs.status === "connecting"
          ? "Connecting to OBS…"
          : (obs.error ?? "Can’t reach OBS.")}{" "}
        The cue show is stored in OBS: open /cue/control once to set up the
        connection.
      </p>
    );
  }
  if (!obs.showLoaded)
    return (
      <p className="m-0 text-[13px] text-[#888]">Reading the show from OBS…</p>
    );
  if (!show || show.cues.length === 0)
    return (
      <p className="m-0 text-[13px] text-[#888]">
        No cue show in OBS yet. Build one in /cue/control.
      </p>
    );

  return (
    <PreviewVolumeContext.Provider value={previewVolume}>
      <p className="mt-0 mb-3 text-xs text-[#888]">
        {show.name || "Untitled show"}. The control panel at /cue/control sends
        each song’s tone as it starts and the scene changes as the show reaches
        them. Changes here save to OBS right away; save or close any open cue
        sheet editor in /cue/control first, or saving it there puts the old
        tones back.
      </p>
      {error && <p className="mt-0 mb-3 text-xs text-red-400">{error}</p>}
      {playlist && (
        <div className="mb-3 flex flex-wrap items-start justify-between gap-x-6 gap-y-2 rounded-md border border-[#2a2a2a] bg-[#161616] px-3 py-2">
          <MusicFolderPicker folder={folder} />
          <PreviewVolumeFader
            volume={previewVolume}
            onChange={setPreviewVolume}
          />
        </div>
      )}
      <ol className="m-0 flex list-none flex-col gap-2 p-0">
        {show.cues.map((cue: Cue, i) =>
          cue.blank && !cue.file ? null : (
            <li key={`${cue.trackNumber}-${cue.startMs}`} className={SONG_ROW}>
              <AmperoToneField
                header={
                  <SongTitle
                    title={
                      cue.blank
                        ? cue.title || "Blank"
                        : `${cue.trackNumber}. ${cue.title}`
                    }
                    artist={cue.artist}
                    meta={
                      playlist && cue.file
                        ? `${formatCueTime(cue.file.durationMs)} long`
                        : `starts ${formatCueTime(cue.startMs)}`
                    }
                  />
                }
                value={cue.ampero}
                onChange={(tone) => void setTone(i, tone)}
                label={cue.title || `song ${i + 1}`}
                withMarks
                loadFile={
                  playlist && index && cue.file
                    ? () => readFromFolder(index, cue.file!.path)
                    : undefined
                }
              />
            </li>
          ),
        )}
      </ol>
    </PreviewVolumeContext.Provider>
  );
}

/** The live Up Next set list: a patch and start scene per song. */
function UpNextTones() {
  const { songs, updateSong, connectionStatus } = useSetlistSongs();
  const [error, setError] = useState<string | null>(null);

  async function setTone(id: string, ampero: AmperoTone | undefined) {
    setError(null);
    try {
      await updateSong(id, { ampero });
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Saving the set list failed",
      );
    }
  }

  if (connectionStatus === "connecting" && songs.length === 0)
    return <p className="m-0 text-[13px] text-[#888]">Loading the set list…</p>;
  if (songs.length === 0)
    return (
      <p className="m-0 text-[13px] text-[#888]">The live set list is empty.</p>
    );

  return (
    <>
      <p className="mt-0 mb-3 text-xs text-[#888]">
        The live set list. /up-next/control sends a song’s patch and start scene
        when it becomes the current song. Up Next has no song clock, so use the
        scene buttons above (or the pedal) during a song.
      </p>
      {error && <p className="mt-0 mb-3 text-xs text-red-400">{error}</p>}
      <ol className="m-0 flex list-none flex-col gap-2 p-0">
        {songs.map((song, i) => (
          <li key={song.id} className={SONG_ROW}>
            <AmperoToneField
              header={
                <SongTitle
                  title={`${i + 1}. ${song.title}`}
                  artist={song.artist}
                  meta={song.isSecret ? "secret" : undefined}
                />
              }
              value={song.ampero}
              onChange={(tone) => void setTone(song.id, tone)}
              label={song.title || `song ${i + 1}`}
              withMarks={false}
            />
          </li>
        ))}
      </ol>
    </>
  );
}

/** /ampero: the Hotone Ampero tone of every song, for cue shows and the Up Next set list. */
export function AmperoTones() {
  const ampero = useAmpero({ switching: false });
  const [tab, setTab] = useState<Source>(loadTab);

  function pick(next: Source) {
    setTab(next);
    try {
      localStorage.setItem(TAB_KEY, next);
    } catch {
      // Not remembered.
    }
  }

  return (
    <AmperoContext.Provider value={ampero}>
      <main className="min-h-screen bg-[#111] px-4 py-6 text-white lg:px-8">
        <div className="mx-auto grid max-w-[1600px] items-start gap-x-6 lg:grid-cols-[minmax(320px,380px)_minmax(0,1fr)]">
          <div className="lg:sticky lg:top-6">
            <h1 className="mt-0 mb-4 text-xl font-bold">Ampero tones</h1>
            <AmperoPanel ampero={ampero} />
          </div>
          <section className={`${PANEL} lg:mt-12`}>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <SectionLabel>Songs</SectionLabel>
              <div role="tablist" className="flex gap-1">
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === "cue"}
                  onClick={() => pick("cue")}
                  className={tab === "cue" ? TAB_ON : TAB_OFF}
                >
                  Cue show
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === "upnext"}
                  onClick={() => pick("upnext")}
                  className={tab === "upnext" ? TAB_ON : TAB_OFF}
                >
                  Up Next set list
                </button>
              </div>
            </div>
            {tab === "cue" ? <CueShowTones /> : <UpNextTones />}
          </section>
        </div>
      </main>
    </AmperoContext.Provider>
  );
}
