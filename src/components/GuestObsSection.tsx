import { useState } from 'react';
import { Plug, Unplug } from 'lucide-react';
import { DEFAULT_OBS_PORT } from '../lib/cueSheet';
import type { GuestObsScenes } from '../hooks/useGuestObsScenes';
import { FIELD, GHOST_BUTTON, PANEL, PRIMARY_BUTTON, SectionLabel } from './cuePanelUi';

const STATUS_TEXT: Record<GuestObsScenes['status'], string> = {
  off: '',
  connecting: 'Connecting to your OBS…',
  connected: 'Connected to your OBS',
  error: 'Not connected',
};

const STATUS_COLOR: Record<GuestObsScenes['status'], string> = {
  off: 'text-[#888]',
  connecting: 'text-[#aaa]',
  connected: 'text-green-400',
  error: 'text-red-400',
};

/**
 * A helper's panel: connect the helper's own OBS so its scenes follow the streamer's set
 * list. Each song's scene for it is picked in the song list ("Your OBS" pickers).
 */
export function GuestObsSection({ guest }: { readonly guest: GuestObsScenes }) {
  const [portDraft, setPortDraft] = useState(String(guest.conn.port));
  const [passwordDraft, setPasswordDraft] = useState(guest.conn.password);

  function connect() {
    const port = Number(portDraft);
    const next = {
      port: Number.isInteger(port) && port > 0 && port < 65536 ? port : DEFAULT_OBS_PORT,
      password: passwordDraft,
    };
    setPortDraft(String(next.port));
    guest.connect(next);
  }

  return (
    <section className={PANEL}>
      <SectionLabel>Your OBS</SectionLabel>
      {guest.status === 'off' ? (
        <>
          <p className="mt-0 mb-3 text-xs text-[#888]">
            Streaming the show too? Connect the OBS on this computer and its scenes can switch with the
            streamer&apos;s set list. The streamer&apos;s OBS isn&apos;t affected.
          </p>
          <form
            className="flex flex-wrap items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              connect();
            }}
          >
            <input
              value={portDraft}
              onChange={(e) => setPortDraft(e.target.value)}
              inputMode="numeric"
              aria-label="Your OBS WebSocket port"
              placeholder="4455"
              className={`${FIELD} w-[90px]`}
            />
            <input
              type="password"
              value={passwordDraft}
              onChange={(e) => setPasswordDraft(e.target.value)}
              aria-label="Your OBS WebSocket password"
              placeholder="WebSocket password (if set)"
              autoComplete="off"
              className={`${FIELD} min-w-[180px] flex-1`}
            />
            <button type="submit" className={PRIMARY_BUTTON}>
              <Plug size={14} />
              Connect my OBS
            </button>
          </form>
          <p className="mt-2 mb-0 text-xs text-[#666]">
            In OBS: Tools → WebSocket Server Settings → Enable WebSocket server. The port and password are only
            remembered in this browser.
          </p>
        </>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className={`text-[13px] font-semibold ${STATUS_COLOR[guest.status]}`}>
              {STATUS_TEXT[guest.status]}
              {guest.status === 'connected' && (
                <span className="font-normal text-[#888]">
                  {' '}
                  · {guest.scenes.length} {guest.scenes.length === 1 ? 'scene' : 'scenes'}
                </span>
              )}
            </span>
            <button type="button" onClick={guest.disconnect} className={GHOST_BUTTON}>
              <Unplug size={14} />
              Disconnect
            </button>
          </div>
          {guest.error && <p className="mt-2 mb-0 text-xs text-red-400">{guest.error}</p>}
          <label className="mt-3 flex cursor-pointer items-center gap-1.5 text-xs text-[#aaa]">
            <input
              type="checkbox"
              checked={guest.autoSwitch}
              onChange={(e) => guest.setAutoSwitch(e.target.checked)}
              className="accent-green-500"
            />
            Switch my OBS scenes at songs
          </label>
          <p className="mt-2 mb-0 text-xs text-[#888]">
            Pick your scene for each song with the <span className="text-[#aaa]">Your OBS</span> pickers in the song
            list.{' '}
            {guest.studioMode && 'Studio Mode is on: each song puts its scene in Preview, then transitions. '}
            Switching follows the streamer&apos;s playback and only happens while this page is open.
          </p>
          {guest.switchError && <p className="mt-2 mb-0 text-xs text-red-400">{guest.switchError}</p>}
        </>
      )}
    </section>
  );
}
