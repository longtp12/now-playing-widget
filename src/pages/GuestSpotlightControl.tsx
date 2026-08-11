import React, { useState } from 'react';
import { useGuestSpotlightStore } from '../hooks/useGuestSpotlightStore';

// ── Connection status indicator ───────────────────────────────────────────────

function ConnectionDot({ status }: { readonly status: 'connecting' | 'subscribed' | 'error' }) {
  let color = '#ef4444';
  if (status === 'subscribed') color = '#22c55e';
  else if (status === 'connecting') color = '#eab308';

  let label = 'Error';
  if (status === 'subscribed') label = 'Connected';
  else if (status === 'connecting') label = 'Connecting…';

  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12, color: '#aaa' }}>
      <span
        style={{
          display: 'inline-block',
          width: 8,
          height: 8,
          borderRadius: '50%',
          background: color,
          boxShadow: `0 0 6px ${color}`,
        }}
      />
      {label}
    </span>
  );
}

// ── Shared input style ────────────────────────────────────────────────────────

const inputStyle: React.CSSProperties = {
  background: '#1a1a1a',
  border: '1px solid #444',
  borderRadius: 6,
  color: '#fff',
  fontSize: 13,
  padding: '7px 10px',
  width: '100%',
  boxSizing: 'border-box',
  outline: 'none',
};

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

  const sectionLabel: React.CSSProperties = {
    display: 'block',
    fontSize: 11,
    color: '#888',
    marginBottom: 4,
    textTransform: 'uppercase',
    letterSpacing: '0.06em',
  };

  const fieldWrap: React.CSSProperties = { marginBottom: 14 };

  return (
    <div
      style={{
        minHeight: '100vh',
        background: '#111',
        color: '#fff',
        padding: 28,
        fontFamily: 'system-ui, -apple-system, sans-serif',
      }}
    >
      <style>{`html, body { width: 100%; height: 100%; }`}</style>
      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 24 }}>
        <h1 style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>Guest Spotlight</h1>
        <ConnectionDot status={connectionStatus} />
      </div>

      {/* Handle + Fetch User */}
      <div style={fieldWrap}>
        <label htmlFor="gs-handle" style={sectionLabel}>TikTok Handle</label>
        <div style={{ display: 'flex', gap: 8 }}>
          <input
            id="gs-handle"
            type="text"
            placeholder="@handle or handle"
            value={handleInput}
            onChange={(e) => setHandleInput(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && canFetch && handleFetchUser()}
            style={{ ...inputStyle, flex: 1 }}
          />
          <button
            onClick={handleFetchUser}
            disabled={!canFetch}
            style={{
              padding: '7px 14px',
              borderRadius: 6,
              border: 'none',
              background: canFetch ? '#7c3aed' : '#333',
              color: canFetch ? '#fff' : '#666',
              fontSize: 13,
              fontWeight: 600,
              cursor: canFetch ? 'pointer' : 'default',
              whiteSpace: 'nowrap',
              display: 'flex',
              alignItems: 'center',
              gap: 6,
            }}
          >
            {isFetching ? (
              <>
                <span
                  style={{
                    display: 'inline-block',
                    width: 12,
                    height: 12,
                    border: '2px solid rgba(255,255,255,0.3)',
                    borderTop: '2px solid #fff',
                    borderRadius: '50%',
                    animation: 'spin 0.6s linear infinite',
                  }}
                />{' '}Fetching…
              </>
            ) : (
              'Fetch User'
            )}
          </button>
        </div>
      </div>

      {/* Display Name */}
      <div style={fieldWrap}>
        <label htmlFor="gs-display-name" style={sectionLabel}>Display Name</label>
        <input
          id="gs-display-name"
          type="text"
          placeholder="Creator's display name"
          value={displayNameInput}
          onChange={(e) => setDisplayNameInput(e.target.value)}
          style={inputStyle}
        />
        {nameStatus === 'failed' && (
          <p style={{ margin: '4px 0 0', fontSize: 11, color: '#f97316' }}>
            Couldn't auto-fetch — edit manually
          </p>
        )}
      </div>

      {/* Avatar URL + live preview */}
      <div style={fieldWrap}>
        <label htmlFor="gs-avatar-url" style={sectionLabel}>Avatar URL</label>
        <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
          <div style={{ flex: 1 }}>
            <input
              id="gs-avatar-url"
              type="text"
              placeholder="https://…"
              value={avatarUrlInput}
              onChange={(e) => setAvatarUrlInput(e.target.value)}
              style={inputStyle}
            />
            {avatarStatus === 'failed' && (
              <p style={{ margin: '4px 0 0', fontSize: 11, color: '#f97316' }}>
                Couldn't auto-fetch — paste a URL manually
              </p>
            )}
          </div>
          {/* Live avatar preview */}
          <div
            style={{
              flexShrink: 0,
              width: 44,
              height: 44,
              borderRadius: '50%',
              overflow: 'hidden',
              background: 'rgba(255,255,255,0.06)',
              border: '1px solid rgba(255,255,255,0.12)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            {avatarUrlInput ? (
              <img
                src={avatarUrlInput}
                alt="Avatar preview"
                style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
              />
            ) : (
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 24 24"
                fill="currentColor"
                style={{ width: 22, height: 22, color: 'rgba(255,255,255,0.25)' }}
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
      <div style={{ display: 'flex', gap: 10, marginTop: 6 }}>
        <button
          onClick={handleSave}
          style={{
            flex: 1,
            padding: '9px 0',
            borderRadius: 6,
            border: 'none',
            background: '#16a34a',
            color: '#fff',
            fontSize: 14,
            fontWeight: 600,
            cursor: 'pointer',
          }}
        >
          Save
        </button>
        <button
          onClick={handleClear}
          style={{
            padding: '9px 18px',
            borderRadius: 6,
            border: '1px solid #444',
            background: 'transparent',
            color: '#aaa',
            fontSize: 14,
            fontWeight: 600,
            cursor: 'pointer',
          }}
        >
          Clear
        </button>
      </div>

      {/* Live preview of what's currently saved */}
      {(guest.displayName || guest.handle) && (
        <div
          style={{
            marginTop: 28,
            padding: '12px 14px',
            borderRadius: 8,
            background: 'rgba(255,255,255,0.04)',
            border: '1px solid rgba(255,255,255,0.08)',
          }}
        >
          <p style={{ margin: '0 0 6px', fontSize: 11, color: '#666', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
            Live overlay
          </p>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <div
              style={{
                width: 36,
                height: 36,
                borderRadius: '50%',
                overflow: 'hidden',
                background: 'rgba(255,255,255,0.06)',
                flexShrink: 0,
              }}
            >
              {guest.avatarUrl && (
                <img
                  src={guest.avatarUrl}
                  alt=""
                  style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                />
              )}
            </div>
            <div>
              <div style={{ fontSize: 13, fontWeight: 700 }}>{guest.displayName}</div>
              {guest.handle && <div style={{ fontSize: 11, color: '#888' }}>@{guest.handle}</div>}
            </div>
          </div>
        </div>
      )}

      {/* Spinner keyframes */}
      <style>{`
        @keyframes spin { to { transform: rotate(360deg); } }
      `}</style>
    </div>
  );
}
