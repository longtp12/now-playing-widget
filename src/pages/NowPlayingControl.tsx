import { useEffect, useState } from 'react';
import { Check, Copy, Trash2 } from 'lucide-react';
import { NowPlayingWidget } from '../components/NowPlayingWidget';
import {
  useExtensionNowPlaying,
  type ExtensionConnectionStatus,
} from '../hooks/useExtensionNowPlaying';

// ── Connection status indicator ───────────────────────────────────────────────

const DOT_COLORS: Record<ExtensionConnectionStatus, string> = {
  subscribed: 'bg-[#22c55e] shadow-[0_0_6px_#22c55e]',
  connecting: 'bg-[#eab308] shadow-[0_0_6px_#eab308]',
  error: 'bg-[#ef4444] shadow-[0_0_6px_#ef4444]',
};

const DOT_LABELS: Record<ExtensionConnectionStatus, string> = {
  subscribed: 'Connected',
  connecting: 'Connecting…',
  error: 'Error',
};

function ConnectionDot({ status }: { readonly status: ExtensionConnectionStatus }) {
  return (
    <span className="inline-flex items-center gap-[5px] text-xs text-[#aaa]">
      <span className={`inline-block size-2 rounded-full ${DOT_COLORS[status]}`} />
      {DOT_LABELS[status]}
    </span>
  );
}

// ── Shared styles ─────────────────────────────────────────────────────────────

const SECTION_LABEL = 'mb-1.5 block text-[11px] tracking-[0.06em] text-[#888] uppercase';

const SOURCE_LABELS = { youtube: 'YouTube', ytmusic: 'YouTube Music' } as const;

const OVERLAY_STYLES = [
  { label: 'Default', query: '' },
  { label: 'Compact', query: '&style=compact' },
  { label: 'Overlay', query: '&style=overlay' },
  { label: 'Neon', query: '&style=neon' },
] as const;

/** "12s ago" / "3m ago", re-rendered by the caller every second. */
function formatAgo(ms: number): string {
  const sec = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (sec < 60) return `${sec}s ago`;
  if (sec < 3600) return `${Math.floor(sec / 60)}m ago`;
  return `${Math.floor(sec / 3600)}h ago`;
}

// ── Control panel ─────────────────────────────────────────────────────────────

export function NowPlayingControl() {
  const { track, isLoading, error, connectionStatus, rowStatus, source, lastUpdateAt, isStale, clear } =
    useExtensionNowPlaying();

  // Re-render each second so "updated Ns ago" keeps counting.
  const [, setTick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setTick((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, []);

  const [copied, setCopied] = useState<string | null>(null);
  async function copy(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(url);
      setTimeout(() => setCopied((cur) => (cur === url ? null : cur)), 1500);
    } catch {
      // Clipboard blocked (insecure origin): the URL is still selectable in the field.
    }
  }

  const stateLabel = isStale
    ? 'Heartbeat lost — extension went quiet'
    : rowStatus === 'playing'
      ? 'Playing'
      : rowStatus === 'paused'
        ? 'Paused'
        : 'Idle — nothing playing';
  const stateColor = isStale
    ? 'text-[#f97316]'
    : rowStatus === 'playing'
      ? 'text-[#22c55e]'
      : 'text-[#aaa]';

  const origin = window.location.origin;

  return (
    <div className="min-h-screen bg-[#111] p-7 text-white">
      <style>{`html, body { width: 100%; height: 100%; }`}</style>

      <div className="mb-6 flex items-center justify-between">
        <h1 className="m-0 text-lg font-bold">Now Playing · Extension</h1>
        <ConnectionDot status={connectionStatus} />
      </div>

      {/* Live status */}
      <div className="mb-6 rounded-lg border border-white/[0.08] bg-white/[0.04] px-3.5 py-3">
        <div className="flex items-center justify-between gap-3">
          <span className={`text-[13px] font-semibold ${stateColor}`}>{stateLabel}</span>
          <span className="text-xs text-[#888]">
            {lastUpdateAt ? `Updated ${formatAgo(lastUpdateAt)}` : 'No update yet'}
          </span>
        </div>
        {source && <p className="mt-1 text-xs text-[#888]">Source: {SOURCE_LABELS[source]}</p>}
        {!lastUpdateAt && (
          <p className="mt-2 text-xs text-[#888]">
            Open YouTube or YouTube Music and switch <strong className="text-[#aaa]">Go live</strong> on
            from the extension&apos;s toolbar icon.
          </p>
        )}
        {error && <p className="mt-2 text-xs text-red-400">{error}</p>}
      </div>

      {/* What the overlay is showing right now */}
      <span className={SECTION_LABEL}>Live overlay</span>
      <div className="mb-6 flex">
        <NowPlayingWidget
          track={track}
          isLoading={isLoading}
          error={error}
          emptyHint="Waiting for the extension…"
        />
      </div>

      <button
        type="button"
        onClick={() => void clear()}
        disabled={!track}
        className="mb-8 flex cursor-pointer items-center gap-1.5 rounded-md border border-[#444] bg-transparent px-3.5 py-[7px] text-[13px] font-semibold text-[#aaa] enabled:hover:text-white disabled:cursor-default disabled:opacity-40"
      >
        <Trash2 size={14} />
        Clear now playing
      </button>

      {/* OBS browser-source URLs */}
      <span className={SECTION_LABEL}>OBS browser source URLs</span>
      <div className="flex flex-col gap-2">
        {OVERLAY_STYLES.map(({ label, query }) => {
          const url = `${origin}/?mode=extension${query}`;
          return (
            <div key={label} className="flex items-center gap-2">
              <span className="w-[68px] shrink-0 text-xs text-[#888]">{label}</span>
              <input
                readOnly
                value={url}
                onFocus={(e) => e.currentTarget.select()}
                aria-label={`${label} overlay URL`}
                className="box-border min-w-0 flex-1 rounded-md border border-[#2a2a2a] bg-[#161616] px-2.5 py-[7px] text-xs text-[#aaa] outline-none"
              />
              <button
                type="button"
                onClick={() => void copy(url)}
                aria-label={`Copy ${label} URL`}
                title="Copy"
                className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md border border-[#2a2a2a] bg-[#161616] text-[#888] hover:text-white"
              >
                {copied === url ? <Check size={14} className="text-[#22c55e]" /> : <Copy size={14} />}
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
