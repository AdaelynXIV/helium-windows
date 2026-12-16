// Copyright 2026 The Helium Authors
// You can use, redistribute, and/or modify this source code under
// the terms of the GPL-3.0 license that can be found in the LICENSE file.

// The "Foxium settings" menu, opened from its button next to the extensions
// (puzzle piece) button. Settings are saved as soon as they change.

const {DEFAULTS, expiryKey, active} = foxiumSettings;
const TABS = ['main', 'muted', 'youtube', 'x'];

const $ = (id) => document.getElementById(id);
let settings = structuredClone(DEFAULTS);
let currentHost = null;

const save = (changes) => {
  Object.assign(settings, changes);
  chrome.storage.local.set(changes);
};

// The site's own domain, without "www." and similar, so that dark mode covers
// all of its pages.
const siteHost = (url) => {
  try {
    const {hostname, protocol} = new URL(url);
    if (!protocol.startsWith('http') || !hostname) {
      return null;
    }
    return hostname.replace(/^(www|m|mobile)\./, '');
  } catch {
    return null;
  }
};

const timeLeft = (until) => {
  const hours = Math.max(1, Math.round((until - Date.now()) / 3600000));
  return hours < 48 ? `${hours}h` : `${Math.round(hours / 24)}d`;
};

const chip = (text, onRemove, until) => {
  const li = document.createElement('li');
  const label = document.createElement('span');
  label.textContent = text;
  li.append(label);
  if (until) {
    const left = document.createElement('span');
    left.className = 'left';
    left.textContent = timeLeft(until);
    left.title = `Muted until ${new Date(until).toLocaleString()}`;
    li.append(left);
  }
  const remove = document.createElement('button');
  remove.type = 'button';
  remove.textContent = '×';
  remove.title = `Remove ${text}`;
  remove.addEventListener('click', onRemove);
  li.append(remove);
  return li;
};

// The menu always opens on the General tab, so the muted lists stay out of
// sight until asked for.
const showTab = (name) => {
  for (const tab of TABS) {
    const button = document.querySelector(`[data-tab="${tab}"]`);
    button.setAttribute('aria-selected', String(tab === name));
    button.tabIndex = tab === name ? 0 : -1;
    $(`page-${tab}`).hidden = tab !== name;
  }
};

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

const renderSummaries = () => {
  const words = active(settings.mutedWords, 'w', settings.muteExpiry).length;
  const accounts =
      active(settings.mutedAccounts, 'a', settings.muteExpiry).length;
  $('muted-count').textContent = words || accounts ?
      [words && plural(words, 'word', 'words'),
       accounts && plural(accounts, 'account', 'accounts')]
          .filter(Boolean).join(', ') :
      'None yet';
  const on = (list) => list.filter(([key]) => settings[key])
                           .map(([, label]) => label);
  const youtube = on([['sponsorSkip', 'skipping sponsors'],
                      ['ytHideShorts', 'no Shorts'],
                      ['ytNoAutoplay', 'no autoplay'],
                      ['ytDislikes', 'dislikes']]);
  $('youtube-summary').textContent =
      youtube.length ? youtube.join(', ') : 'Nothing switched on';
  const x = on([['xHideAds', 'no ads'],
                ['xHideSuggestions', 'no suggestions'],
                ['xFollowingTab', 'opens on Following']]);
  $('x-summary').textContent = x.length ? x.join(', ') : 'Nothing switched on';
};

// Renders a muted list (words or accounts) with its remove buttons.
const renderList = (key, kind, listId, emptyText) => {
  const list = $(listId);
  list.replaceChildren();
  const entries = active(settings[key], kind, settings.muteExpiry);
  if (!entries.length) {
    const empty = document.createElement('li');
    empty.className = 'empty';
    empty.textContent = emptyText;
    list.append(empty);
    return;
  }
  for (const entry of entries) {
    const until = settings.muteExpiry[expiryKey(kind, entry)];
    list.append(chip(entry, () => {
      const expiry = {...settings.muteExpiry};
      delete expiry[expiryKey(kind, entry)];
      save({[key]: settings[key].filter((e) => e !== entry),
            muteExpiry: expiry});
      render();
    }, until));
  }
};

const renderDark = () => {
  const toggle = $('dark-toggle');
  if (currentHost) {
    $('dark-site').textContent = currentHost;
    toggle.disabled = false;
    toggle.checked = settings.darkSites.includes(currentHost);
  }
  const list = $('dark-list');
  list.replaceChildren();
  for (const host of settings.darkSites) {
    list.append(chip(host, () => {
      save({darkSites: settings.darkSites.filter((h) => h !== host)});
      renderDark();
    }));
  }
  $('dark-list-wrap').hidden = settings.darkSites.length === 0;
};

const renderSponsor = () => {
  const box = $('sponsor-categories');
  box.classList.toggle('off', !settings.sponsorSkip);
  for (const input of box.querySelectorAll('input')) {
    input.checked = settings.sponsorCategories.includes(input.value);
    input.disabled = !settings.sponsorSkip;
  }
};

const render = () => {
  renderList('mutedWords', 'w', 'word-list', 'No muted words yet.');
  renderList('mutedAccounts', 'a', 'account-list', 'No muted accounts yet.');
  renderDark();
  renderSponsor();
  renderSummaries();
  for (const input of document.querySelectorAll('[data-site]')) {
    input.checked = settings.muteSites[input.dataset.site] !== false;
  }
  for (const input of document.querySelectorAll('[data-setting]')) {
    input.checked = !!settings[input.dataset.setting];
  }
};

// Tabs.
for (const button of document.querySelectorAll('[data-tab]')) {
  button.addEventListener('click', () => showTab(button.dataset.tab));
}
for (const button of document.querySelectorAll('[data-open]')) {
  button.addEventListener('click', () => showTab(button.dataset.open));
}
document.querySelector('.tabs').addEventListener('keydown', (event) => {
  const step = {ArrowLeft: -1, ArrowRight: 1}[event.key];
  if (!step) {
    return;
  }
  const current = TABS.findIndex((tab) => !$(`page-${tab}`).hidden);
  const next = TABS[(current + step + TABS.length) % TABS.length];
  showTab(next);
  document.querySelector(`[data-tab="${next}"]`).focus();
});

// Adding to a muted list, for the chosen time.
const addMuted = (key, kind, raw) => {
  const entry = raw.trim().replace(/\s+/g, ' ');
  if (!entry) {
    return;
  }
  const duration = Number($('mute-duration').value);
  const list = settings[key].filter(
      (e) => e.toLowerCase() !== entry.toLowerCase());
  const expiry = {...settings.muteExpiry};
  if (duration) {
    expiry[expiryKey(kind, entry)] = Date.now() + duration;
  } else {
    delete expiry[expiryKey(kind, entry)];
  }
  save({[key]: [...list, entry], muteExpiry: expiry});
  render();
};

$('word-form').addEventListener('submit', (event) => {
  event.preventDefault();
  addMuted('mutedWords', 'w', $('word-input').value);
  $('word-input').value = '';
});
$('account-form').addEventListener('submit', (event) => {
  event.preventDefault();
  addMuted('mutedAccounts', 'a', $('account-input').value);
  $('account-input').value = '';
});

$('dark-toggle').addEventListener('change', (event) => {
  const others = settings.darkSites.filter((h) => h !== currentHost);
  save({darkSites: event.target.checked ? [...others, currentHost] : others});
  renderDark();
});

for (const input of document.querySelectorAll('[data-site]')) {
  input.addEventListener('change', () => {
    save({muteSites: {...settings.muteSites,
                      [input.dataset.site]: input.checked}});
  });
}

for (const input of document.querySelectorAll('[data-setting]')) {
  input.addEventListener('change', () => {
    save({[input.dataset.setting]: input.checked});
    renderSponsor();
    renderSummaries();
  });
}

$('sponsor-categories').addEventListener('change', () => {
  const chosen = Array.from(
      $('sponsor-categories').querySelectorAll('input:checked'),
      (input) => input.value);
  save({sponsorCategories: chosen});
});

// Choosing a file closes this menu, so backups get a page of their own.
$('open-backup').addEventListener('click', () => {
  chrome.tabs.create({url: chrome.runtime.getURL('backup.html')});
  window.close();
});

showTab('main');

// Nothing can be changed until the saved settings are loaded, so that an early
// change isn't lost.
document.body.inert = true;
chrome.storage.local.get(DEFAULTS, (stored) => {
  settings = {...structuredClone(DEFAULTS), ...stored};
  document.body.inert = false;
  chrome.tabs.query({active: true, currentWindow: true}, ([tab]) => {
    currentHost = tab ? siteHost(tab.url || '') : null;
    render();
  });
  render();
});
