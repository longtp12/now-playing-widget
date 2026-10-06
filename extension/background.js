// Service worker: receives snapshots from content.js and PATCHes the single
// extension_now_playing row in Supabase. Config lives in chrome.storage.local
// (set on the options page) so no keys are committed to the repo.
//
// Nothing is sent unless the "Live" toggle in the popup is on (`enabled === true`).
// It defaults to off, so installing the extension never publishes by surprise.

/** @typedef {{ videoId: string|null, title: string, artist: string, album: string,
 *   artworkUrl: string|null, source: 'youtube'|'ytmusic', status: 'playing'|'paused'|'offline',
 *   positionMs: number|null, durationMs: number|null, playbackRate: number }} Snapshot */

// Content scripts only attach to tabs that load after the extension does. On install
// or reload, inject into the YouTube tabs that are already open so a refresh isn't needed.
chrome.runtime.onInstalled.addListener(async () => {
  const tabs = await chrome.tabs.query({
    url: ['https://www.youtube.com/*', 'https://music.youtube.com/*'],
  });
  for (const tab of tabs) {
    chrome.scripting
      .executeScript({ target: { tabId: tab.id }, files: ['content.js'] })
      .catch(() => {}); // discarded or restricted tab: it will pick the script up on next load
  }
});

chrome.storage.local.get('enabled').then(({ enabled }) => {
  if (enabled !== true) setBadge('OFF', '#52525b');
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type !== 'snapshot') return false;
  publish(message.snapshot).then(sendResponse);
  return true; // keep the channel open for the async response
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !changes.enabled) return;
  if (changes.enabled.newValue === true) {
    // Content scripts listen for the same change and publish right away.
    setBadge('', '#15803d');
  } else {
    // Going off: clear the widget instead of leaving the last track on screen.
    setBadge('OFF', '#52525b');
    patchRow({ status: 'offline', updated_at: new Date().toISOString() });
  }
});

async function getConfig() {
  const { supabaseUrl, supabaseKey, enabled } = await chrome.storage.local.get([
    'supabaseUrl',
    'supabaseKey',
    'enabled',
  ]);
  return { supabaseUrl, supabaseKey, enabled: enabled === true };
}

/**
 * PATCH the single row. Doesn't check the Live toggle: callers decide.
 * @returns {Promise<{ ok: boolean, reason?: string }>}
 */
async function patchRow(fields) {
  const { supabaseUrl, supabaseKey } = await getConfig();
  if (!supabaseUrl || !supabaseKey) {
    setBadge('SET', '#b45309');
    return { ok: false, reason: 'not-configured' };
  }
  try {
    const res = await fetch(
      `${supabaseUrl.replace(/\/+$/, '')}/rest/v1/extension_now_playing?id=eq.1`,
      {
        method: 'PATCH',
        headers: {
          apikey: supabaseKey,
          Authorization: `Bearer ${supabaseKey}`,
          'Content-Type': 'application/json',
          Prefer: 'return=minimal',
        },
        body: JSON.stringify(fields),
      },
    );
    if (!res.ok) {
      setBadge('ERR', '#b91c1c');
      return { ok: false, reason: `http-${res.status}` };
    }
    return { ok: true };
  } catch {
    setBadge('ERR', '#b91c1c');
    return { ok: false, reason: 'network' };
  }
}

/** @param {Snapshot} s */
async function publish(s) {
  if (!(await getConfig()).enabled) return { ok: false, reason: 'off' };

  const result = await patchRow({
    video_id: s.videoId,
    title: s.title,
    artist: s.artist,
    album: s.album,
    artwork_url: s.artworkUrl,
    source: s.source,
    status: s.status,
    position_ms: s.positionMs,
    duration_ms: s.durationMs,
    playback_rate: s.playbackRate,
    updated_at: new Date().toISOString(),
  });
  if (result.ok) setBadge(s.status === 'playing' ? 'ON' : '', '#15803d');
  chrome.storage.local.set({ lastWrite: { at: Date.now(), title: s.title, ...result } });
  return result;
}

function setBadge(text, color) {
  chrome.action.setBadgeText({ text });
  chrome.action.setBadgeBackgroundColor({ color });
}
