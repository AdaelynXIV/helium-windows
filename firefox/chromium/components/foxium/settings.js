// Copyright 2026 The Helium Authors
// You can use, redistribute, and/or modify this source code under
// the terms of the GPL-3.0 license that can be found in the LICENSE file.

// Foxium's settings, as kept in chrome.storage.local, shared by the settings
// menu, the backup page, the background worker and the content scripts.

var foxiumSettings = (() => {
  const DEFAULTS = {
    // Muting.
    mutedWords: [],
    mutedAccounts: [],
    // When temporary mutes end, in ms since 1970, by expiryKey().
    muteExpiry: {},
    muteSites: {youtube: true, reddit: true, x: true},
    showNotice: true,
    // YouTube.
    sponsorSkip: true,
    sponsorCategories: ['sponsor', 'selfpromo', 'interaction'],
    ytHideShorts: false,
    ytNoAutoplay: false,
    ytDislikes: false,
    // X.
    xHideAds: false,
    xHideSuggestions: false,
    xFollowingTab: false,
    // Everywhere.
    darkSites: [],
    autoPip: true,
  };

  // The key of a muted word ("w") or account ("a") in muteExpiry.
  const expiryKey = (kind, entry) => `${kind}:${entry.toLowerCase()}`;

  // The entries of a muted list that haven't run out.
  const active = (list, kind, expiry, now = Date.now()) =>
      (list || []).filter((entry) => {
        const until = (expiry || {})[expiryKey(kind, entry)];
        return !until || until > now;
      });

  // When the next temporary mute ends, or null.
  const nextExpiry = (expiry, now = Date.now()) => {
    const times = Object.values(expiry || {}).filter((t) => t > now);
    return times.length ? Math.min(...times) : null;
  };

  // Removes mutes that have run out, returning the changes to save, or null.
  const pruned = (stored, now = Date.now()) => {
    const expiry = {...(stored.muteExpiry || {})};
    const words = active(stored.mutedWords, 'w', expiry, now);
    const accounts = active(stored.mutedAccounts, 'a', expiry, now);
    let changed = words.length !== (stored.mutedWords || []).length ||
        accounts.length !== (stored.mutedAccounts || []).length;
    for (const [key, until] of Object.entries(expiry)) {
      if (until <= now) {
        delete expiry[key];
        changed = true;
      }
    }
    return changed ?
        {mutedWords: words, mutedAccounts: accounts, muteExpiry: expiry} :
        null;
  };

  // Keeps only known settings of the right type, for restoring a backup.
  const sanitize = (data) => {
    const clean = {};
    for (const [key, fallback] of Object.entries(DEFAULTS)) {
      if (!(key in data)) {
        continue;
      }
      const value = data[key];
      if (Array.isArray(fallback)) {
        if (Array.isArray(value)) {
          clean[key] = value.filter((v) => typeof v === 'string')
                           .map((v) => v.slice(0, 200));
        }
      } else if (typeof fallback === 'object') {
        if (value && typeof value === 'object' && !Array.isArray(value)) {
          clean[key] = Object.fromEntries(Object.entries(value).filter(
              ([, v]) => typeof v === typeof Object.values(fallback)[0] ||
                         (key === 'muteExpiry' && typeof v === 'number')));
        }
      } else if (typeof value === typeof fallback) {
        clean[key] = value;
      }
    }
    return clean;
  };

  return {DEFAULTS, expiryKey, active, nextExpiry, pruned, sanitize};
})();
