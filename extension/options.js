const urlInput = document.getElementById('url');
const keyInput = document.getElementById('key');
const statusEl = document.getElementById('status');

chrome.storage.local.get(['supabaseUrl', 'supabaseKey']).then((cfg) => {
  urlInput.value = cfg.supabaseUrl ?? '';
  keyInput.value = cfg.supabaseKey ?? '';
});

document.getElementById('save').addEventListener('click', async () => {
  await chrome.storage.local.set({
    supabaseUrl: urlInput.value.trim(),
    supabaseKey: keyInput.value.trim(),
  });
  statusEl.textContent = 'Saved';
  setTimeout(() => (statusEl.textContent = ''), 2000);
});
