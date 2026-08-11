import React, { useState } from 'react';
import DatePicker from 'react-datepicker';
import 'react-datepicker/dist/react-datepicker.css';
import { useCountdownStore } from '../hooks/useCountdownStore';
import type { CountdownWidthMode } from '../types/countdown';

const WIDTH_MODE_OPTIONS: { value: CountdownWidthMode; label: string; hint: string }[] = [
  { value: 'auto', label: 'Auto', hint: 'Fits the title/timer, capped at 300px' },
  { value: 'fixed', label: 'Fixed 300px', hint: 'Always 300px wide' },
  { value: 'manual', label: 'Manual', hint: 'Set an exact width + title line count' },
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

// ── Dark theme for react-datepicker ───────────────────────────────────────────
// Scoped to .cd-datepicker-popper / .cd-datepicker-wrapper so it never leaks
// to any other date picker this app might add later.

const datePickerTheme = `
  .cd-datepicker-wrapper { display: block; width: 100%; }
  .cd-datepicker-input {
    background: #1a1a1a;
    border: 1px solid #444;
    border-radius: 6px;
    color: #fff;
    font-size: 13px;
    padding: 7px 10px;
    width: 100%;
    box-sizing: border-box;
    outline: none;
    font-family: inherit;
  }
  .cd-datepicker-input:focus { border-color: #16a34a; }
  .cd-datepicker-input::placeholder { color: #666; }
  .cd-datepicker-popper { z-index: 20; }
  .cd-datepicker-popper .react-datepicker {
    background: #1a1a1a;
    border: 1px solid #333;
    border-radius: 10px;
    overflow: hidden;
    font-family: inherit;
    box-shadow: 0 12px 32px rgba(0,0,0,0.5);
  }
  .cd-datepicker-popper .react-datepicker__triangle { display: none; }
  .cd-datepicker-popper .react-datepicker__header {
    background: #202020;
    border-bottom: 1px solid #333;
    padding-top: 10px;
  }
  .cd-datepicker-popper .react-datepicker__current-month,
  .cd-datepicker-popper .react-datepicker-time__header {
    color: #fff;
    font-size: 13px;
    font-weight: 700;
  }
  .cd-datepicker-popper .react-datepicker__day-name {
    color: #666;
    font-size: 11px;
  }
  .cd-datepicker-popper .react-datepicker__navigation-icon::before {
    border-color: #888;
  }
  .cd-datepicker-popper .react-datepicker__navigation:hover .react-datepicker__navigation-icon::before {
    border-color: #fff;
  }
  .cd-datepicker-popper .react-datepicker__day {
    color: #ccc;
    font-size: 12px;
  }
  .cd-datepicker-popper .react-datepicker__day:hover {
    background: rgba(255,255,255,0.08);
  }
  .cd-datepicker-popper .react-datepicker__day--outside-month { color: #444; }
  .cd-datepicker-popper .react-datepicker__day--selected,
  .cd-datepicker-popper .react-datepicker__day--keyboard-selected {
    background: #16a34a !important;
    color: #fff !important;
    font-weight: 600;
  }
  .cd-datepicker-popper .react-datepicker__day--today { font-weight: 700; color: #4ade80; }
  .cd-datepicker-popper .react-datepicker__input-time-container {
    background: #202020;
    border-top: 1px solid #333;
    margin: 0;
    padding: 8px 10px;
    display: flex;
    align-items: center;
  }
  .cd-datepicker-popper .react-datepicker-time__caption {
    color: #888;
    font-size: 12px;
    margin-right: 8px;
  }
  .cd-datepicker-popper .react-datepicker-time__input {
    margin-left: 0 !important;
  }
  .cd-datepicker-popper .react-datepicker__close-icon::after {
    background: transparent;
    color: #666;
    font-size: 18px;
  }
  .cd-datepicker-popper .react-datepicker__close-icon:hover::after { color: #aaa; }
`;

const HOURS = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0'));
const MINUTES = Array.from({ length: 60 }, (_, i) => String(i).padStart(2, '0'));

const timeSelectStyle: React.CSSProperties = {
  background: '#1a1a1a',
  border: '1px solid #444',
  borderRadius: 5,
  color: '#fff',
  fontSize: 13,
  padding: '4px 6px',
  outline: 'none',
};

/**
 * Replaces react-datepicker's default time input with separate hour/minute
 * dropdowns. `value` arrives as "HH:mm" (set via `timeFormat` on DatePicker);
 * `onChange` must be called with a string in that same format.
 */
function CustomTimeInput({ value, onChange }: { readonly value?: string; readonly onChange?: (time: string) => void }) {
  const [hour, minute] = (value ?? '00:00').split(':');

  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
      <select
        aria-label="Hour"
        value={hour ?? '00'}
        onChange={(e) => onChange?.(`${e.target.value}:${minute ?? '00'}`)}
        style={timeSelectStyle}
      >
        {HOURS.map((h) => (
          <option key={h} value={h}>{h}</option>
        ))}
      </select>
      <span style={{ color: '#666' }}>:</span>
      <select
        aria-label="Minute"
        value={minute ?? '00'}
        onChange={(e) => onChange?.(`${hour ?? '00'}:${e.target.value}`)}
        style={timeSelectStyle}
      >
        {MINUTES.map((m) => (
          <option key={m} value={m}>{m}</option>
        ))}
      </select>
    </div>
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

export function CountdownControl() {
  const { countdown, connectionStatus, loaded, setCountdown, clearCountdown } = useCountdownStore();

  const [titleInput, setTitleInput] = useState('');
  const [targetDate, setTargetDate] = useState<Date | null>(null);
  const [backgroundUrlInput, setBackgroundUrlInput] = useState('');
  const [widthModeInput, setWidthModeInput] = useState<CountdownWidthMode>('auto');
  const [manualWidthInput, setManualWidthInput] = useState(300);
  const [manualRowsInput, setManualRowsInput] = useState(2);

  // Load current row into form fields once the store has actually finished
  // fetching — gating on `loaded` (not a local one-shot flag) so this waits
  // for the real data instead of firing on the initial default state.
  const [hydrated, setHydrated] = useState(false);
  React.useEffect(() => {
    if (loaded && !hydrated) {
      setTitleInput(countdown.title);
      setTargetDate(countdown.targetTime ? new Date(countdown.targetTime) : null);
      setBackgroundUrlInput(countdown.backgroundUrl ?? '');
      setWidthModeInput(countdown.widthMode);
      setManualWidthInput(countdown.manualWidth ?? 300);
      setManualRowsInput(countdown.manualRows ?? 2);
      setHydrated(true);
    }
  }, [countdown, loaded, hydrated]);

  async function handleSave() {
    await setCountdown({
      title: titleInput.trim() || 'Pre-Show',
      targetTime: targetDate ? targetDate.toISOString() : null,
      backgroundUrl: backgroundUrlInput.trim() || null,
      widthMode: widthModeInput,
      manualWidth: manualWidthInput,
      manualRows: manualRowsInput,
    });
  }

  async function handleReset() {
    await clearCountdown();
    setTitleInput('Pre-Show');
    setTargetDate(null);
    setBackgroundUrlInput('');
    setWidthModeInput('auto');
    setManualWidthInput(300);
    setManualRowsInput(2);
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
      <style>{datePickerTheme}</style>

      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 24 }}>
        <h1 style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>Countdown</h1>
        <ConnectionDot status={connectionStatus} />
      </div>

      {/* Title */}
      <div style={fieldWrap}>
        <label htmlFor="cd-title" style={sectionLabel}>Title</label>
        <input
          id="cd-title"
          type="text"
          placeholder="Pre-Show"
          value={titleInput}
          onChange={(e) => setTitleInput(e.target.value)}
          style={inputStyle}
        />
      </div>

      {/* Target Time */}
      <div style={fieldWrap}>
        <label htmlFor="cd-target" style={sectionLabel}>Target Time</label>
        <DatePicker
          id="cd-target"
          selected={targetDate}
          onChange={(date: Date | null) => setTargetDate(date)}
          showTimeInput
          timeFormat="HH:mm"
          customTimeInput={<CustomTimeInput />}
          dateFormat="MMM d, yyyy HH:mm"
          placeholderText="Select a date and time"
          isClearable
          wrapperClassName="cd-datepicker-wrapper"
          className="cd-datepicker-input"
          popperClassName="cd-datepicker-popper"
          autoComplete="off"
        />
      </div>

      {/* Background Image URL + live preview */}
      <div style={fieldWrap}>
        <label htmlFor="cd-bg" style={sectionLabel}>Background Image URL</label>
        <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
          <input
            id="cd-bg"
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
            <label htmlFor="cd-width" style={sectionLabel}>Width (px)</label>
            <input
              id="cd-width"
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
            <label htmlFor="cd-rows" style={sectionLabel}>Title Max Rows</label>
            <input
              id="cd-rows"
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
          onClick={handleReset}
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
          Reset to defaults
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
        <div style={{ fontSize: 13, fontWeight: 700 }}>{countdown.title}</div>
        <div style={{ fontSize: 11, color: '#888' }}>
          {countdown.targetTime
            ? `Target: ${new Date(countdown.targetTime).toLocaleString()}`
            : 'No target time set'}
        </div>
      </div>
    </div>
  );
}
