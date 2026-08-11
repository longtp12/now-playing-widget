import React, { useState } from 'react';
import { useStreamBannerStore } from '../hooks/useStreamBannerStore';
import type { StreamBannerWidthMode } from '../types/streamBanner';

const WIDTH_MODE_OPTIONS: { value: StreamBannerWidthMode; label: string; hint: string }[] = [
  { value: 'auto', label: 'Auto', hint: 'Fits the text, capped at 300px' },
  { value: 'fixed', label: 'Fixed 300px', hint: 'Always 300px wide' },
  { value: 'manual', label: 'Manual', hint: 'Set an exact width + line count' },
];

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

const sectionLabel: React.CSSProperties = {
  display: 'block',
  fontSize: 11,
  color: '#888',
  marginBottom: 4,
  textTransform: 'uppercase',
  letterSpacing: '0.06em',
};

const fieldWrap: React.CSSProperties = { marginBottom: 14 };

// ── Control panel ─────────────────────────────────────────────────────────────

export function StreamBannerControl() {
  const { banner, connectionStatus, loaded, setBanner, clearBanner } = useStreamBannerStore();

  const [streamNameInput, setStreamNameInput] = useState('');
  const [backgroundUrlInput, setBackgroundUrlInput] = useState('');
  const [widthModeInput, setWidthModeInput] = useState<StreamBannerWidthMode>('auto');
  const [manualWidthInput, setManualWidthInput] = useState(300);
  const [manualRowsInput, setManualRowsInput] = useState(2);

  // Load current row into form fields once the store has actually finished
  // fetching — gating on `loaded` (not a local one-shot flag) so this waits
  // for the real data instead of firing on the initial default state.
  const [hydrated, setHydrated] = useState(false);
  React.useEffect(() => {
    if (loaded && !hydrated) {
      setStreamNameInput(banner.streamName ?? '');
      setBackgroundUrlInput(banner.backgroundUrl ?? '');
      setWidthModeInput(banner.widthMode);
      setManualWidthInput(banner.manualWidth ?? 300);
      setManualRowsInput(banner.manualRows ?? 2);
      setHydrated(true);
    }
  }, [banner, loaded, hydrated]);

  async function handleSave() {
    await setBanner({
      streamName: streamNameInput.trim() || null,
      backgroundUrl: backgroundUrlInput.trim() || null,
      widthMode: widthModeInput,
      manualWidth: manualWidthInput,
      manualRows: manualRowsInput,
    });
  }

  async function handleClearName() {
    await clearBanner();
    setStreamNameInput('');
  }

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
        <h1 style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>Stream Banner</h1>
        <ConnectionDot status={connectionStatus} />
      </div>

      {/* Stream Name */}
      <div style={fieldWrap}>
        <label htmlFor="sb-name" style={sectionLabel}>Stream Name</label>
        <input
          id="sb-name"
          type="text"
          placeholder="Leave empty to show 'LIVE'"
          value={streamNameInput}
          onChange={(e) => setStreamNameInput(e.target.value)}
          style={inputStyle}
        />
      </div>

      {/* Background Image URL + live preview */}
      <div style={fieldWrap}>
        <label htmlFor="sb-bg" style={sectionLabel}>Background Image URL</label>
        <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
          <input
            id="sb-bg"
            type="text"
            placeholder="https://…"
            value={backgroundUrlInput}
            onChange={(e) => setBackgroundUrlInput(e.target.value)}
            style={{ ...inputStyle, flex: 1 }}
          />
          <div
            style={{
              flexShrink: 0,
              width: 44,
              height: 44,
              borderRadius: 8,
              overflow: 'hidden',
              background: 'rgba(255,255,255,0.06)',
              border: '1px solid rgba(255,255,255,0.12)',
            }}
          >
            {backgroundUrlInput && (
              <img
                src={backgroundUrlInput}
                alt="Background preview"
                style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
              />
            )}
          </div>
        </div>
      </div>

      {/* Width Mode */}
      <div style={fieldWrap}>
        <span style={sectionLabel}>Width Mode</span>
        <div style={{ display: 'flex', gap: 6 }}>
          {WIDTH_MODE_OPTIONS.map((opt) => {
            const active = widthModeInput === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => setWidthModeInput(opt.value)}
                title={opt.hint}
                style={{
                  flex: 1,
                  padding: '8px 6px',
                  borderRadius: 6,
                  border: active ? '1px solid #16a34a' : '1px solid #444',
                  background: active ? 'rgba(22,163,74,0.15)' : '#1a1a1a',
                  color: active ? '#4ade80' : '#aaa',
                  fontSize: 12,
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
        <p style={{ margin: '6px 0 0', fontSize: 11, color: '#666' }}>
          {WIDTH_MODE_OPTIONS.find((o) => o.value === widthModeInput)?.hint}
        </p>
      </div>

      {/* Manual width + rows — only relevant in Manual mode */}
      {widthModeInput === 'manual' && (
        <div style={{ display: 'flex', gap: 12, ...fieldWrap }}>
          <div style={{ flex: 1 }}>
            <label htmlFor="sb-width" style={sectionLabel}>Width (px)</label>
            <input
              id="sb-width"
              type="number"
              min={100}
              max={800}
              step={10}
              value={manualWidthInput}
              onChange={(e) => setManualWidthInput(Number(e.target.value) || 0)}
              style={inputStyle}
            />
          </div>
          <div style={{ flex: 1 }}>
            <label htmlFor="sb-rows" style={sectionLabel}>Max Rows</label>
            <input
              id="sb-rows"
              type="number"
              min={1}
              max={5}
              step={1}
              value={manualRowsInput}
              onChange={(e) => setManualRowsInput(Number(e.target.value) || 1)}
              style={inputStyle}
            />
          </div>
        </div>
      )}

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
          onClick={handleClearName}
          title="Clears the stream name only — background image is left untouched"
          style={{
            padding: '9px 18px',
            borderRadius: 6,
            border: '1px solid #444',
            background: 'transparent',
            color: '#aaa',
            fontSize: 14,
            fontWeight: 600,
            cursor: 'pointer',
            whiteSpace: 'nowrap',
          }}
        >
          Clear stream name
        </button>
      </div>

      {/* Live preview of what's currently saved */}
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
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span
            style={{
              width: 8,
              height: 8,
              borderRadius: '50%',
              background: '#ef4444',
              boxShadow: '0 0 6px rgba(239,68,68,0.8)',
              flexShrink: 0,
            }}
          />
          <span style={{ fontSize: 13, fontWeight: 700 }}>
            {banner.streamName?.trim() ? banner.streamName : 'LIVE'}
          </span>
        </div>
      </div>
    </div>
  );
}
