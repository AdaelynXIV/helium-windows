// Copyright 2026 The Helium Authors
// You can use, redistribute, and/or modify this source code under
// the terms of the GPL-3.0 license that can be found in the LICENSE file.

// The "Foxium settings" menu, opened from its button next to the extensions
// (puzzle piece) button. Settings are saved as soon as they change.

const DEFAULTS = {
  mutedWords: [],
  muteSites: {youtube: true, reddit: true, x: true},
  showNotice: true,
  sponsorSkip: true,
  sponsorCategories: ['sponsor', 'selfpromo', 'interaction'],
  darkSites: [],
};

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

const chip = (text, onRemove) => {
  const li = document.createElement('li');
  const label = document.createElement('span');
  label.textContent = text;
  const remove = document.createElement('button');
  remove.type = 'button';
  remove.textContent = '×';
  remove.title = `Remove ${text}`;
  remove.addEventListener('click', onRemove);
  li.append(label, remove);
  return li;
};

// Switches between the main page and the muted words page. The menu always
// opens on the main page, so the list stays out of sight until asked for.
const showTab = (name) => {
  for (const tab of ['main', 'muted']) {
    $(`tab-${tab}`).setAttribute('aria-selected', String(tab === name));
    $(`page-${tab}`).hidden = tab !== name;
  }
  if (name === 'muted') {
    $('word-input').focus();
  }
};

const renderCount = () => {
  const count = settings.mutedWords.length;
  $('muted-count').textContent = count === 0 ? 'None yet' :
      count === 1 ? '1 word' : `${count} words`;
};

const renderWords = () => {
  renderCount();
  const list = $('word-list');
  list.replaceChildren();
  if (!settings.mutedWords.length) {
    const empty = document.createElement('li');
    empty.className = 'empty';
    empty.style.background = 'none';
    empty.textContent = 'No muted words yet.';
    list.append(empty);
    return;
  }
  for (const word of settings.mutedWords) {
    list.append(chip(word, () => {
      save({mutedWords: settings.mutedWords.filter((w) => w !== word)});
      renderWords();
    }));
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
  $('sponsor-toggle').checked = settings.sponsorSkip;
  const box = $('sponsor-categories');
  box.classList.toggle('off', !settings.sponsorSkip);
  for (const input of box.querySelectorAll('input')) {
    input.checked = settings.sponsorCategories.includes(input.value);
    input.disabled = !settings.sponsorSkip;
  }
};

const render = () => {
  renderWords();
  renderDark();
  renderSponsor();
  for (const input of document.querySelectorAll('[data-site]')) {
    input.checked = settings.muteSites[input.dataset.site] !== false;
  }
  $('notice-toggle').checked = settings.showNotice;
};

$('tab-main').addEventListener('click', () => showTab('main'));
$('tab-muted').addEventListener('click', () => showTab('muted'));
$('open-muted').addEventListener('click', () => showTab('muted'));
// Arrow keys move between tabs, as in other tab lists.
document.querySelector('.tabs').addEventListener('keydown', (event) => {
  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    const next = $('tab-main').getAttribute('aria-selected') === 'true' ?
        'muted' : 'main';
    showTab(next);
    $(`tab-${next}`).focus();
  }
});

$('word-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const input = $('word-input');
  const word = input.value.trim().replace(/\s+/g, ' ');
  input.value = '';
  if (!word) {
    return;
  }
  const exists = settings.mutedWords.some(
      (w) => w.toLowerCase() === word.toLowerCase());
  if (!exists) {
    save({mutedWords: [...settings.mutedWords, word]});
  }
  renderWords();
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

$('notice-toggle').addEventListener('change', (event) => {
  save({showNotice: event.target.checked});
});

$('sponsor-toggle').addEventListener('change', (event) => {
  save({sponsorSkip: event.target.checked});
  renderSponsor();
});

$('sponsor-categories').addEventListener('change', () => {
  const chosen = Array.from(
      $('sponsor-categories').querySelectorAll('input:checked'),
      (input) => input.value);
  save({sponsorCategories: chosen});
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
