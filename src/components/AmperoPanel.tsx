import { Link } from 'react-router-dom';
import { Guitar, ListMusic, RefreshCw, Usb } from 'lucide-react';
import { PATCH_COUNT, SCENE_COUNT, patchLabel } from '../lib/ampero';
import type { Ampero, AmperoLink } from '../hooks/useAmpero';
import { GHOST_BUTTON, PANEL, PRIMARY_BUTTON, SectionLabel } from './cuePanelUi';

const SCENE_BUTTON = 'h-9 min-w-9 cursor-pointer rounded-md border px-2 text-[13px] font-semibold disabled:cursor-default disabled:opacity-40';
const SCENE_ON = `${SCENE_BUTTON} border-sky-400/60 bg-sky-400/15 text-sky-300`;
const SCENE_OFF = `${SCENE_BUTTON} border-[#2a2a2a] bg-transparent text-[#aaa] enabled:hover:text-white`;
const SELECT =
  'box-border min-w-0 cursor-pointer rounded-md border border-[#2a2a2a] bg-[#111] px-2.5 py-[7px] text-[13px] text-white outline-none focus:border-white/30 disabled:cursor-default disabled:opacity-40';

const LINK_TEXT: Record<AmperoLink, string> = {
  unsupported: 'This browser has no Web MIDI: use Chrome or Edge.',
  off: 'Not connected',
  asking: 'Waiting for the browser’s MIDI prompt…',
  denied: 'MIDI was refused',
  'no-device': 'No Ampero found: plug it in over USB and close the Hotone editor',
  connected: 'Connected',
};

const LINK_DOT: Record<AmperoLink, string> = {
  unsupported: 'bg-[#555]',
  off: 'bg-[#555]',
  asking: 'bg-amber-400',
  denied: 'bg-red-400',
  'no-device': 'bg-amber-400',
  connected: 'bg-green-500',
};

const SCENES = Array.from({ length: SCENE_COUNT }, (_, i) => i);
const PATCHES = Array.from({ length: PATCH_COUNT }, (_, i) => i);

function currentLabel(ampero: Ampero): string {
  if (ampero.currentPatch === null) return 'Patch unknown';
  const name = ampero.patchNames?.[ampero.currentPatch];
  const scene = ampero.currentScene === null ? '' : ` · Scene ${ampero.currentScene + 1}`;
  return `${patchLabel(ampero.currentPatch)}${name ? ` ${name}` : ''}${scene}`;
}

function AutoSwitch({ ampero }: { readonly ampero: Ampero }) {
  return (
    <label
      className="flex cursor-pointer items-center gap-1.5 text-xs text-[#aaa]"
      title="Off: songs don't change the Ampero. Use it if a tone is wrong mid-show"
    >
      <input type="checkbox" checked={ampero.auto} onChange={(e) => ampero.setAuto(e.target.checked)} className="cursor-pointer accent-green-500" />
      Switch with the songs
    </label>
  );
}

/** Connect, read the patches, and switch patch and scene by hand. */
export function AmperoPanel({ ampero }: { readonly ampero: Ampero }) {
  const connected = ampero.link === 'connected';
  const readAt = ampero.patchNamesAt ? new Date(ampero.patchNamesAt).toLocaleString() : null;

  return (
    <section className={PANEL}>
      <div className="flex flex-wrap items-center justify-between gap-x-3">
        <SectionLabel>Ampero II Stage</SectionLabel>
        <AutoSwitch ampero={ampero} />
      </div>

      <div className="flex flex-wrap items-center gap-2 text-[13px] text-[#aaa]">
        <span className={`size-2 shrink-0 rounded-full ${LINK_DOT[ampero.link]}`} aria-hidden="true" />
        <span>{LINK_TEXT[ampero.link]}</span>
        {connected && ampero.portName && <span className="text-[#666]">({ampero.portName})</span>}
        {ampero.link !== 'connected' && ampero.link !== 'unsupported' && (
          <button type="button" onClick={() => void ampero.connect()} disabled={ampero.link === 'asking'} className={PRIMARY_BUTTON}>
            <Usb size={15} />
            Connect
          </button>
        )}
      </div>

      {ampero.ports.length > 0 && !connected && (
        <label className="mt-2 flex flex-wrap items-center gap-2 text-xs text-[#888]">
          MIDI port
          <select value={ampero.portName ?? ''} onChange={(e) => ampero.choosePort(e.target.value)} className={SELECT}>
            <option value="" disabled>
              Pick the Ampero’s port
            </option>
            {ampero.ports.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
        </label>
      )}

      {ampero.error && <p className="mt-2 mb-0 text-xs text-red-400">{ampero.error}</p>}

      {connected && (
        <>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => void ampero.readPatches()} disabled={ampero.readingPatches} className={GHOST_BUTTON}>
              <ListMusic size={15} />
              {ampero.readingPatches ? 'Reading…' : 'Read patch names'}
            </button>
            <button type="button" onClick={() => void ampero.sync()} className={GHOST_BUTTON} title="Ask the Ampero which patch and scene it's on">
              <RefreshCw size={15} />
              Ask the pedal
            </button>
            <span className="text-xs text-[#666]">
              {readAt ? `Names read ${readAt}` : 'Read the names once, at soundcheck. Not during a song: it can take a few seconds.'}
            </span>
          </div>

          <div className="mt-4 flex flex-col gap-2">
            <div className="flex items-center gap-2 text-[13px] text-white">
              <Guitar size={15} className="text-sky-300" />
              {currentLabel(ampero)}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={ampero.currentPatch ?? ''}
                onChange={(e) => e.target.value !== '' && ampero.apply({ patch: Number(e.target.value) }, { forcePatch: true })}
                aria-label="Load a patch now"
                className={`${SELECT} max-w-full flex-1 sm:max-w-80`}
              >
                <option value="" disabled>
                  Load a patch…
                </option>
                {PATCHES.map((i) => (
                  <option key={i} value={i}>
                    {ampero.patchNames?.[i] ? `${patchLabel(i)}  ${ampero.patchNames[i]}` : patchLabel(i)}
                  </option>
                ))}
              </select>
              <div role="group" aria-label="Scene" className="flex gap-1">
                {SCENES.map((s) => (
                  <button
                    key={s}
                    type="button"
                    aria-pressed={ampero.currentScene === s}
                    onClick={() => ampero.apply({ scene: s })}
                    title={ampero.sceneNames?.[s] || `Scene ${s + 1}`}
                    className={ampero.currentScene === s ? SCENE_ON : SCENE_OFF}
                  >
                    {s + 1}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </>
      )}
    </section>
  );
}

/**
 * One line for the control panels: whether the pedal is connected, which patch it's on,
 * whether this tab switches it, and a link to the tone editor.
 */
export function AmperoStatusBar({ ampero, note }: { readonly ampero: Ampero; readonly note?: string }) {
  const connected = ampero.link === 'connected';
  let role: string | null = null;
  if (connected && ampero.role === 'other-tab') role = 'Another tab switches the Ampero';

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg border border-[#2a2a2a] bg-[#161616] px-3 py-2 text-xs text-[#aaa]">
      <span className="flex items-center gap-1.5 font-semibold text-[#ddd]">
        <span className={`size-2 shrink-0 rounded-full ${LINK_DOT[ampero.link]}`} aria-hidden="true" />
        Ampero
      </span>
      <span>{connected ? currentLabel(ampero) : LINK_TEXT[ampero.link]}</span>
      {ampero.link !== 'connected' && ampero.link !== 'unsupported' && (
        <button
          type="button"
          onClick={() => void ampero.connect()}
          disabled={ampero.link === 'asking'}
          className="flex cursor-pointer items-center gap-1 rounded-md border border-green-500/40 bg-transparent px-2 py-0.5 text-xs font-semibold text-green-400 hover:bg-green-500/10 disabled:cursor-default disabled:opacity-40"
        >
          <Usb size={14} />
          Connect
        </button>
      )}
      {role && (
        <span className="flex items-center gap-1.5 text-amber-300">
          {role}
          <button
            type="button"
            onClick={ampero.takeOver}
            className="cursor-pointer rounded-md border border-amber-400/50 bg-transparent px-2 py-0.5 text-xs text-amber-300 hover:bg-amber-400/10"
          >
            Switch from here
          </button>
        </span>
      )}
      {connected && <AutoSwitch ampero={ampero} />}
      {note && <span className="text-[#666]">{note}</span>}
      {ampero.error && <span className="text-red-400">{ampero.error}</span>}
      <Link to="/ampero" target="_blank" rel="noopener" className="ml-auto text-sky-300 no-underline hover:underline">
        Edit tones
      </Link>
    </div>
  );
}
