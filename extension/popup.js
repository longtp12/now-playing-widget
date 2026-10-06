const liveInput = document.getElementById('live');
const stateEl = document.getElementById('state');
const hintEl = document.getElementById('hint');

function render(enabled) {
  liveInput.checked = enabled;
  stateEl.textContent = enabled ? 'Live — sending what you play' : 'Off — nothing is sent';
  stateEl.classList.toggle('live', enabled);
}

chrome.storage.local.get(['enabled', 'supabaseUrl', 'supabaseKey']).then((cfg) => {
  render(cfg.enabled === true);
  hintEl.hidden = !!(cfg.supabaseUrl && cfg.supabaseKey);
});

liveInput.addEventListener('change', () => {
  render(liveInput.checked);
  chrome.storage.local.set({ enabled: liveInput.checked });
});

document.getElementById('settings').addEventListener('click', (e) => {
  e.preventDefault();
  chrome.runtime.openOptionsPage();
});

// ── Diagnostics: what this tab sees and how the last write went ────────────────
const debugEl = document.getElementById('debug');
const ago = (t) => (t ? `${Math.round((Date.now() - t) / 1000)}s ago` : 'never');

async function showDebug() {
  const lines = [];
  const { lastWrite } = await chrome.storage.local.get('lastWrite');
  // lastFocusedWindow, not currentWindow: some Chromium browsers open the popup as its own window
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  try {
    if (!tab) throw new Error('no active tab found');
    const d = await chrome.tabs.sendMessage(tab.id, { type: 'debug' });
    lines.push(
      d.ad
        ? 'Tab: ad playing (not sent)'
        : d.snapshot
          ? `Tab: ${d.snapshot.status} — ${d.snapshot.artist} / ${d.snapshot.title}`
          : d.hasVideo
            ? 'Tab: video found but no title yet'
            : 'Tab: no watchable video here',
    );
    lines.push(`Sending: ${d.live ? 'on' : 'off'}, last sent ${ago(d.lastSentAt)}`);
  } catch (err) {
    const host = tab?.url ? new URL(tab.url).hostname : 'unknown page';
    lines.push(`Tab (${host}): no response from the page script. Refresh the tab (F5).`);
    lines.push(`(${err.message})`);
  }
  lines.push(
    lastWrite
      ? `Last write: ${lastWrite.ok ? 'ok' : `FAILED (${lastWrite.reason})`}, ${ago(lastWrite.at)}`
      : 'Last write: none yet',
  );
  debugEl.textContent = lines.join('\n');
}
showDebug();
setInterval(showDebug, 1000);
