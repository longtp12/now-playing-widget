import React, { useState } from 'react';
import { useStreamBannerStore } from '../hooks/useStreamBannerStore';
import type { StreamBannerWidthMode } from '../types/streamBanner';

const WIDTH_MODE_OPTIONS: { value: StreamBannerWidthMode; label: string; hint: string }[] = [
  { value: 'auto', label: 'Auto', hint: 'Fits the text, capped at 300px' },
  { value: 'fixed', label: 'Fixed 300px', hint: 'Always 300px wide' },
  { value: 'manual', label: 'Manual', hint: 'Set an exact width + line count' },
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

// ── Shared styles ─────────────────────────────────────────────────────────────

const INPUT =
  'box-border w-full rounded-md border border-[#444] bg-[#1a1a1a] px-2.5 py-[7px] text-[13px] text-white outline-none';

const SECTION_LABEL = 'mb-1 block text-[11px] tracking-[0.06em] text-[#888] uppercase';

const FIELD_WRAP = 'mb-3.5';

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
    <div className="min-h-screen bg-[#111] p-7 text-white">
      <style>{`html, body { width: 100%; height: 100%; }`}</style>
      {/* Header */}
      <div className="mb-6 flex items-center justify-between">
        <h1 className="m-0 text-lg font-bold">Stream Banner</h1>
        <ConnectionDot status={connectionStatus} />
      </div>

      {/* Stream Name */}
      <div className={FIELD_WRAP}>
        <label htmlFor="sb-name" className={SECTION_LABEL}>Stream Name</label>
        <input
          id="sb-name"
          type="text"
          placeholder="Leave empty to show 'LIVE'"
          value={streamNameInput}
          onChange={(e) => setStreamNameInput(e.target.value)}
          className={INPUT}
        />
      </div>

      {/* Background Image URL + live preview */}
      <div className={FIELD_WRAP}>
        <label htmlFor="sb-bg" className={SECTION_LABEL}>Background Image URL</label>
        <div className="flex items-start gap-2.5">
          <input
            id="sb-bg"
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
            <label htmlFor="sb-width" className={SECTION_LABEL}>Width (px)</label>
            <input
              id="sb-width"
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
            <label htmlFor="sb-rows" className={SECTION_LABEL}>Max Rows</label>
            <input
              id="sb-rows"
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
          onClick={handleClearName}
          title="Clears the stream name only — background image is left untouched"
          className="cursor-pointer rounded-md border border-[#444] bg-transparent px-[18px] py-[9px] text-sm font-semibold whitespace-nowrap text-[#aaa]"
        >
          Clear stream name
        </button>
      </div>

      {/* Live preview of what's currently saved */}
      <div className="mt-7 rounded-lg border border-white/[0.08] bg-white/[0.04] px-3.5 py-3">
        <p className="mb-1.5 text-[11px] tracking-[0.06em] text-[#666] uppercase">
          Live overlay
        </p>
        <div className="flex items-center gap-2">
          <span className="size-2 shrink-0 rounded-full bg-[#ef4444] shadow-[0_0_6px_rgba(239,68,68,0.8)]" />
          <span className="text-[13px] font-bold">
            {banner.streamName?.trim() ? banner.streamName : 'LIVE'}
          </span>
        </div>
      </div>
    </div>
  );
}
