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

const TIME_SELECT =
  'rounded-[5px] border border-[#444] bg-[#1a1a1a] px-1.5 py-1 text-[13px] text-white outline-none';

/**
 * Replaces react-datepicker's default time input with separate hour/minute
 * dropdowns. `value` arrives as "HH:mm" (set via `timeFormat` on DatePicker);
 * `onChange` must be called with a string in that same format.
 */
function CustomTimeInput({ value, onChange }: { readonly value?: string; readonly onChange?: (time: string) => void }) {
  const [hour, minute] = (value ?? '00:00').split(':');

  return (
    <div className="flex items-center gap-1.5">
      <select
        aria-label="Hour"
        value={hour ?? '00'}
        onChange={(e) => onChange?.(`${e.target.value}:${minute ?? '00'}`)}
        className={TIME_SELECT}
      >
        {HOURS.map((h) => (
          <option key={h} value={h}>{h}</option>
        ))}
      </select>
      <span className="text-[#666]">:</span>
      <select
        aria-label="Minute"
        value={minute ?? '00'}
        onChange={(e) => onChange?.(`${hour ?? '00'}:${e.target.value}`)}
        className={TIME_SELECT}
      >
        {MINUTES.map((m) => (
          <option key={m} value={m}>{m}</option>
        ))}
      </select>
    </div>
  );
}

// ── Shared styles ─────────────────────────────────────────────────────────────

const INPUT =
  'box-border w-full rounded-md border border-[#444] bg-[#1a1a1a] px-2.5 py-[7px] text-[13px] text-white outline-none';

const SECTION_LABEL = 'mb-1 block text-[11px] tracking-[0.06em] text-[#888] uppercase';

const FIELD_WRAP = 'mb-3.5';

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
    <div className="min-h-screen bg-[#111] p-7 text-white">
      <style>{`html, body { width: 100%; height: 100%; }`}</style>
      <style>{datePickerTheme}</style>

      {/* Header */}
      <div className="mb-6 flex items-center justify-between">
        <h1 className="m-0 text-lg font-bold">Countdown</h1>
        <ConnectionDot status={connectionStatus} />
      </div>

      {/* Title */}
      <div className={FIELD_WRAP}>
        <label htmlFor="cd-title" className={SECTION_LABEL}>Title</label>
        <input
          id="cd-title"
          type="text"
          placeholder="Pre-Show"
          value={titleInput}
          onChange={(e) => setTitleInput(e.target.value)}
          className={INPUT}
        />
      </div>

      {/* Target Time */}
      <div className={FIELD_WRAP}>
        <label htmlFor="cd-target" className={SECTION_LABEL}>Target Time</label>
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
      <div className={FIELD_WRAP}>
        <label htmlFor="cd-bg" className={SECTION_LABEL}>Background Image URL</label>
        <div className="flex items-start gap-2.5">
          <input
            id="cd-bg"
            type="text"
            placeholder="https://…"
            value={backgroundUrlInput}
            onChange={(e) => setBackgroundUrlInput(e.target.value)}
            className={`${INPUT} flex-1`}
          />
          <div className="size-11 shrink-0 overflow-hidden rounded-lg border border-white/[0.12] bg-white/[0.06]">
            {backgroundUrlInput && (
              <img
                src={backgroundUrlInput}
                alt="Background preview"
                className="block size-full object-cover"
              />
            )}
          </div>
        </div>
      </div>

      {/* Width Mode */}
      <div className={FIELD_WRAP}>
        <span className={SECTION_LABEL}>Width Mode</span>
        <div className="flex gap-1.5">
          {WIDTH_MODE_OPTIONS.map((opt) => {
            const active = widthModeInput === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => setWidthModeInput(opt.value)}
                title={opt.hint}
                className={`flex-1 cursor-pointer rounded-md border px-1.5 py-2 text-xs font-semibold ${
                  active
                    ? 'border-[#16a34a] bg-[rgba(22,163,74,0.15)] text-[#4ade80]'
                    : 'border-[#444] bg-[#1a1a1a] text-[#aaa]'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
        <p className="mt-1.5 text-[11px] text-[#666]">
          {WIDTH_MODE_OPTIONS.find((o) => o.value === widthModeInput)?.hint}
        </p>
      </div>

      {/* Manual width + rows — only relevant in Manual mode */}
      {widthModeInput === 'manual' && (
        <div className={`flex gap-3 ${FIELD_WRAP}`}>
          <div className="flex-1">
            <label htmlFor="cd-width" className={SECTION_LABEL}>Width (px)</label>
            <input
              id="cd-width"
              type="number"
              min={100}
              max={800}
              step={10}
              value={manualWidthInput}
              onChange={(e) => setManualWidthInput(Number(e.target.value) || 0)}
              className={INPUT}
            />
          </div>
          <div className="flex-1">
            <label htmlFor="cd-rows" className={SECTION_LABEL}>Title Max Rows</label>
            <input
              id="cd-rows"
              type="number"
              min={1}
              max={5}
              step={1}
              value={manualRowsInput}
              onChange={(e) => setManualRowsInput(Number(e.target.value) || 1)}
              className={INPUT}
            />
          </div>
        </div>
      )}

      {/* Action buttons */}
      <div className="mt-1.5 flex gap-2.5">
        <button
          onClick={handleSave}
          className="flex-1 cursor-pointer rounded-md border-none bg-[#16a34a] py-[9px] text-sm font-semibold text-white"
        >
          Save
        </button>
        <button
          onClick={handleReset}
          className="cursor-pointer rounded-md border border-[#444] bg-transparent px-[18px] py-[9px] text-sm font-semibold text-[#aaa]"
        >
          Reset to defaults
        </button>
      </div>

      {/* Live preview of what's currently saved */}
      <div className="mt-7 rounded-lg border border-white/[0.08] bg-white/[0.04] px-3.5 py-3">
        <p className="mb-1.5 text-[11px] tracking-[0.06em] text-[#666] uppercase">
          Live overlay
        </p>
        <div className="text-[13px] font-bold">{countdown.title}</div>
        <div className="text-[11px] text-[#888]">
          {countdown.targetTime
            ? `Target: ${new Date(countdown.targetTime).toLocaleString()}`
            : 'No target time set'}
        </div>
      </div>
    </div>
  );
}
