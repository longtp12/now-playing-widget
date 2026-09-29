import React, { useState } from 'react';
import { useGuestSpotlightStore } from '../hooks/useGuestSpotlightStore';

// ── Connection status indicator ───────────────────────────────────────────────

const DOT_COLORS = {
  subscribed: 'bg-[#22c55e] shadow-[0_0_6px_#22c55e]',
  connecting: 'bg-[#eab308] shadow-[0_0_6px_#eab308]',
  error: 'bg-[#ef4444] shadow-[0_0_6px_#ef4444]',
} as const;

const DOT_LABELS = { subscribed: 'Connected', connecting: 'Connecting…', error: 'Error' } as const;

function ConnectionDot({ status }: { readonly status: 'connecting' | 'subscribed' | 'error' }) {
  return (
    <span className="inline-flex items-center gap-[5px] text-xs text-[#aaa]">
      <span className={`inline-block size-2 rounded-full ${DOT_COLORS[status]}`} />
      {DOT_LABELS[status]}
    </span>
  );
}

// ── Shared styles ─────────────────────────────────────────────────────────────

const INPUT =
  'box-border w-full rounded-md border border-[#444] bg-[#1a1a1a] px-2.5 py-[7px] text-[13px] text-white outline-none';

const SECTION_LABEL = 'mb-1 block text-[11px] tracking-[0.06em] text-[#888] uppercase';

const FIELD_WRAP = 'mb-3.5';

const FIELD_WARNING = 'mt-1 text-[11px] text-[#f97316]';

// ── Control panel ─────────────────────────────────────────────────────────────

export function GuestSpotlightControl() {
  const { guest, connectionStatus, setGuest, clearGuest } = useGuestSpotlightStore();

  // Local form state — pre-seeded from the live Supabase row when it loads
  const [handleInput, setHandleInput] = useState('');
  const [displayNameInput, setDisplayNameInput] = useState('');
  const [avatarUrlInput, setAvatarUrlInput] = useState('');

  // Fetch status per field
  const [isFetching, setIsFetching] = useState(false);
  const [nameStatus, setNameStatus] = useState<'idle' | 'ok' | 'failed'>('idle');
  const [avatarStatus, setAvatarStatus] = useState<'idle' | 'ok' | 'failed'>('idle');

  // ── Load current row into form fields once the hook has hydrated ─────────
  // This runs once when the hook loads the initial Supabase row so the form
  // shows whatever was last saved (instead of blank fields on first open).
  const [hydrated, setHydrated] = useState(false);
  React.useEffect(() => {
    if (!hydrated && (guest.displayName || guest.handle || guest.avatarUrl)) {
      setDisplayNameInput(guest.displayName ?? '');
      setHandleInput(guest.handle ?? '');
      setAvatarUrlInput(guest.avatarUrl ?? '');
      setHydrated(true);
    }
  }, [guest, hydrated]);

  // ── Fetch User ────────────────────────────────────────────────────────────
  async function handleFetchUser() {
    const rawHandle = handleInput.trim().replace(/^@/, '');
    if (!rawHandle) return;

    setIsFetching(true);
    setNameStatus('idle');
    setAvatarStatus('idle');

    // Strip the handle field of any leading "@" and keep it clean for storage
    setHandleInput(rawHandle);

    // Fire both calls in parallel — they are fully independent.
    // NOTE: TikTok oEmbed supports profile URLs for creator accounts and returns
    // author_name. It returns 400 for non-existent or non-creator handles — in
    // that case we fall back to using the handle itself as a placeholder.
    const [oembedResult, avatarResult] = await Promise.allSettled([
      // 1. TikTok oEmbed for the display name
      fetch(`https://www.tiktok.com/oembed?url=https://www.tiktok.com/@${rawHandle}`)
        .then((r) => r.json())
        .then((json) => {
          const name: string = json?.author_name ?? '';
          if (!name) throw new Error('no author_name');
          return name;
        }),

      // 2. Avatar scraper via our own serverless endpoint
      fetch(`/api/tiktok-avatar?handle=${encodeURIComponent(rawHandle)}`)
        .then((r) => r.json())
        .then((json) => {
          if (!json.avatarUrl) throw new Error(json.error ?? 'no avatarUrl');
          return json.avatarUrl as string;
        }),
    ]);

    // Populate fields with whatever was retrieved (or fall back gracefully)
    if (oembedResult.status === 'fulfilled') {
      setDisplayNameInput(oembedResult.value);
      setNameStatus('ok');
    } else {
      // Fall back to the handle itself as a placeholder the user can correct
      setDisplayNameInput(rawHandle);
      setNameStatus('failed');
    }

    if (avatarResult.status === 'fulfilled') {
      setAvatarUrlInput(avatarResult.value);
      setAvatarStatus('ok');
    } else {
      setAvatarUrlInput('');
      setAvatarStatus('failed');
    }

    setIsFetching(false);
  }

  // ── Save ──────────────────────────────────────────────────────────────────
  async function handleSave() {
    const cleanHandle = handleInput.trim().replace(/^@/, '');
    await setGuest({
      displayName: displayNameInput.trim() || null,
      handle: cleanHandle || null,
      avatarUrl: avatarUrlInput.trim() || null,
    });
  }

  // ── Clear ─────────────────────────────────────────────────────────────────
  async function handleClear() {
    await clearGuest();
    setHandleInput('');
    setDisplayNameInput('');
    setAvatarUrlInput('');
    setNameStatus('idle');
    setAvatarStatus('idle');
    setHydrated(false);
  }

  const canFetch = handleInput.trim().replace(/^@/, '').length > 0 && !isFetching;

  // ── Render ────────────────────────────────────────────────────────────────

  return (
    <div className="min-h-screen bg-[#111] p-7 text-white">
      <style>{`html, body { width: 100%; height: 100%; }`}</style>
      {/* Header */}
      <div className="mb-6 flex items-center justify-between">
        <h1 className="m-0 text-lg font-bold">Guest Spotlight</h1>
        <ConnectionDot status={connectionStatus} />
      </div>

      {/* Handle + Fetch User */}
      <div className={FIELD_WRAP}>
        <label htmlFor="gs-handle" className={SECTION_LABEL}>TikTok Handle</label>
        <div className="flex gap-2">
          <input
            id="gs-handle"
            type="text"
            placeholder="@handle or handle"
            value={handleInput}
            onChange={(e) => setHandleInput(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && canFetch && handleFetchUser()}
            className={`${INPUT} flex-1`}
          />
          <button
            onClick={handleFetchUser}
            disabled={!canFetch}
            className={`flex items-center gap-1.5 rounded-md border-none px-3.5 py-[7px] text-[13px] font-semibold whitespace-nowrap ${
              canFetch ? 'cursor-pointer bg-[#7c3aed] text-white' : 'cursor-default bg-[#333] text-[#666]'
            }`}
          >
            {isFetching ? (
              <>
                <span className="inline-block size-3 animate-spin rounded-full border-2 border-white/30 border-t-white"
                />{' '}Fetching…
              </>
            ) : (
              'Fetch User'
            )}
          </button>
        </div>
      </div>

      {/* Display Name */}
      <div className={FIELD_WRAP}>
        <label htmlFor="gs-display-name" className={SECTION_LABEL}>Display Name</label>
        <input
          id="gs-display-name"
          type="text"
          placeholder="Creator's display name"
          value={displayNameInput}
          onChange={(e) => setDisplayNameInput(e.target.value)}
          className={INPUT}
        />
        {nameStatus === 'failed' && (
          <p className={FIELD_WARNING}>
            Couldn't auto-fetch — edit manually
          </p>
        )}
      </div>

      {/* Avatar URL + live preview */}
      <div className={FIELD_WRAP}>
        <label htmlFor="gs-avatar-url" className={SECTION_LABEL}>Avatar URL</label>
        <div className="flex items-start gap-2.5">
          <div className="flex-1">
            <input
              id="gs-avatar-url"
              type="text"
              placeholder="https://…"
              value={avatarUrlInput}
              onChange={(e) => setAvatarUrlInput(e.target.value)}
              className={INPUT}
            />
            {avatarStatus === 'failed' && (
              <p className={FIELD_WARNING}>
                Couldn't auto-fetch — paste a URL manually
              </p>
            )}
          </div>
          {/* Live avatar preview */}
          <div className="flex size-11 shrink-0 items-center justify-center overflow-hidden rounded-full border border-white/[0.12] bg-white/[0.06]">
            {avatarUrlInput ? (
              <img
                src={avatarUrlInput}
                alt="Avatar preview"
                className="block size-full object-cover"
              />
            ) : (
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 24 24"
                fill="currentColor"
                className="size-[22px] text-white/25"
              >
                <path
                  fillRule="evenodd"
                  d="M7.5 6a4.5 4.5 0 1 1 9 0 4.5 4.5 0 0 1-9 0ZM3.751 20.105a8.25 8.25 0 0 1 16.498 0 .75.75 0 0 1-.437.695A18.683 18.683 0 0 1 12 22.5c-2.786 0-5.433-.608-7.812-1.7a.75.75 0 0 1-.437-.695Z"
                  clipRule="evenodd"
                />
              </svg>
            )}
          </div>
        </div>
      </div>

      {/* Action buttons */}
      <div className="mt-1.5 flex gap-2.5">
        <button
          onClick={handleSave}
          className="flex-1 cursor-pointer rounded-md border-none bg-[#16a34a] py-[9px] text-sm font-semibold text-white"
        >
          Save
        </button>
        <button
          onClick={handleClear}
          className="cursor-pointer rounded-md border border-[#444] bg-transparent px-[18px] py-[9px] text-sm font-semibold text-[#aaa]"
        >
          Clear
        </button>
      </div>

      {/* Live preview of what's currently saved */}
      {(guest.displayName || guest.handle) && (
        <div className="mt-7 rounded-lg border border-white/[0.08] bg-white/[0.04] px-3.5 py-3">
          <p className="mb-1.5 text-[11px] tracking-[0.06em] text-[#666] uppercase">
            Live overlay
          </p>
          <div className="flex items-center gap-2.5">
            <div className="size-9 shrink-0 overflow-hidden rounded-full bg-white/[0.06]">
              {guest.avatarUrl && (
                <img
                  src={guest.avatarUrl}
                  alt=""
                  className="block size-full object-cover"
                />
              )}
            </div>
            <div>
              <div className="text-[13px] font-bold">{guest.displayName}</div>
              {guest.handle && <div className="text-[11px] text-[#888]">@{guest.handle}</div>}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
