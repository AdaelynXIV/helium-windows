// Copyright 2026 The Helium Authors
// You can use, redistribute, and/or modify this source code under
// the terms of the GPL-3.0 license that can be found in the LICENSE file.

// Saves Foxium's settings to a file, and restores them from one.

const {DEFAULTS, sanitize} = foxiumSettings;
const status = document.getElementById('status');

document.getElementById('backup').addEventListener('click', () => {
  chrome.storage.local.get(DEFAULTS, (settings) => {
    const backup = {foxiumBackup: 1, savedAt: new Date().toISOString(),
                    settings};
    const blob = new Blob([JSON.stringify(backup, null, 2)],
                          {type: 'application/json'});
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download =
        `foxium-settings-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10000);
    status.textContent = 'Backup saved to your downloads.';
  });
});

document.getElementById('restore-file').addEventListener('change', async (event) => {
  const [file] = event.target.files;
  event.target.value = '';
  if (!file) {
    return;
  }
  try {
    const data = JSON.parse(await file.text());
    if (data?.foxiumBackup !== 1 || typeof data.settings !== 'object') {
      throw new Error('not a backup');
    }
    const settings = sanitize(data.settings);
    // Anything missing from the backup goes back to its default.
    await chrome.storage.local.set({...structuredClone(DEFAULTS), ...settings});
    status.textContent = 'Settings restored.';
  } catch {
    status.textContent = 'That file isn’t a Foxium backup.';
  }
});
