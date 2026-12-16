// Copyright 2026 The Helium Authors
// You can use, redistribute, and/or modify this source code under
// the terms of the GPL-3.0 license that can be found in the LICENSE file.

// Foxium's background worker: looks up sponsor segments, and turns dark mode
// on and off for the sites the user chose.

importScripts('settings.js');

const SPONSORBLOCK_API = 'https://sponsor.ajay.app/api/skipSegments/';
const DARK_SCRIPT_ID = 'foxium-dark-mode';

// Sponsor segments by video, for this session.
const segmentCache = new Map();

const sha256Hex = async (text) => {
  const digest = await crypto.subtle.digest(
      'SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest),
                    (b) => b.toString(16).padStart(2, '0')).join('');
};

// Asks for every video whose ID hash starts like this one's, so SponsorBlock
// doesn't learn which video is being watched.
const fetchSegments = async (videoId, categories) => {
  const key = `${videoId}|${categories.join(',')}`;
  if (segmentCache.has(key)) {
    return segmentCache.get(key);
  }
  const prefix = (await sha256Hex(videoId)).slice(0, 4);
  const url = SPONSORBLOCK_API + prefix +
      `?categories=${encodeURIComponent(JSON.stringify(categories))}` +
      `&actionTypes=${encodeURIComponent(JSON.stringify(['skip']))}`;
  let segments = [];
  try {
    const response = await fetch(url, {credentials: 'omit'});
    if (response.ok) {
      const videos = await response.json();
      const entry = videos.find((v) => v.videoID === videoId);
      segments = (entry?.segments || []).map((s) => ({
        category: s.category,
        start: s.segment[0],
        end: s.segment[1],
      }));
    }
    // 404 means no segments for these videos.
  } catch {
    return [];
  }
  segmentCache.set(key, segments);
  return segments;
};

// Dislike counts, estimated by Return YouTube Dislike, by video.
const dislikeCache = new Map();
const fetchDislikes = async (videoId) => {
  if (dislikeCache.has(videoId)) {
    return dislikeCache.get(videoId);
  }
  try {
    const response = await fetch(
        `https://returnyoutubedislikeapi.com/votes?videoId=${videoId}`,
        {credentials: 'omit'});
    if (!response.ok) {
      return null;
    }
    const {dislikes} = await response.json();
    if (typeof dislikes === 'number') {
      dislikeCache.set(videoId, dislikes);
      return dislikes;
    }
  } catch {}
  return null;
};

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === 'foxium-dislikes' &&
      /^[\w-]{11}$/.test(message.videoId || '')) {
    fetchDislikes(message.videoId).then((dislikes) => sendResponse({dislikes}));
    return true;
  }
  if (message?.type === 'foxium-segments' &&
      /^[\w-]{11}$/.test(message.videoId || '')) {
    fetchSegments(message.videoId, message.categories || ['sponsor'])
        .then((segments) => sendResponse({segments}));
    return true;
  }
  return false;
});

// Dark mode ---------------------------------------------------------------

const patternsFor = (host) => [`*://${host}/*`, `*://*.${host}/*`];

const hostMatches = (url, hosts) => {
  try {
    const {hostname, protocol} = new URL(url);
    if (!protocol.startsWith('http')) {
      return false;
    }
    return hosts.some((h) => hostname === h || hostname.endsWith('.' + h));
  } catch {
    return false;
  }
};

// Registers the dark mode stylesheet for the chosen sites, so it applies from
// the first paint of every page load.
const syncDarkModeScripts = async (hosts) => {
  const existing = await chrome.scripting.getRegisteredContentScripts(
      {ids: [DARK_SCRIPT_ID]});
  if (existing.length) {
    await chrome.scripting.unregisterContentScripts({ids: [DARK_SCRIPT_ID]});
  }
  if (!hosts.length) {
    return;
  }
  await chrome.scripting.registerContentScripts([{
    id: DARK_SCRIPT_ID,
    matches: hosts.flatMap(patternsFor),
    css: ['dark.css'],
    runAt: 'document_start',
    persistAcrossSessions: true,
  }]);
};

// Applies a change to tabs that are already open.
const updateOpenTabs = async (oldHosts, newHosts) => {
  const tabs = await chrome.tabs.query({});
  for (const tab of tabs) {
    if (!tab.url) {
      continue;
    }
    const was = hostMatches(tab.url, oldHosts);
    const now = hostMatches(tab.url, newHosts);
    if (was === now) {
      continue;
    }
    const target = {tabId: tab.id};
    try {
      await chrome.scripting.executeScript({
        target,
        func: (light) => {
          document.documentElement.toggleAttribute('data-foxium-light', light);
        },
        args: [!now],
      });
      if (now) {
        // Does nothing if the page already has it.
        await chrome.scripting.insertCSS({target, files: ['dark.css']});
      }
    } catch {
      // Pages that extensions can't change, like the new tab page.
    }
  }
};

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.darkSites) {
    const oldHosts = changes.darkSites.oldValue || [];
    const newHosts = changes.darkSites.newValue || [];
    syncDarkModeScripts(newHosts).then(() => updateOpenTabs(oldHosts, newHosts));
  }
});

// Auto picture-in-picture --------------------------------------------------

// pip.js offers the browser a way to put the playing video in
// picture-in-picture, which it uses when the tab is switched away from.
const PIP_SCRIPT_ID = 'foxium-auto-pip';

const syncPipScript = async (enabled) => {
  const existing = await chrome.scripting.getRegisteredContentScripts(
      {ids: [PIP_SCRIPT_ID]});
  if (existing.length && !enabled) {
    await chrome.scripting.unregisterContentScripts({ids: [PIP_SCRIPT_ID]});
  } else if (!existing.length && enabled) {
    await chrome.scripting.registerContentScripts([{
      id: PIP_SCRIPT_ID,
      matches: ['https://*/*'],
      js: ['pip.js'],
      world: 'MAIN',
      runAt: 'document_start',
      persistAcrossSessions: true,
    }]);
  }
};

// Open pages get the change too; pip.js reads the switch from an attribute.
const updatePipTabs = async (enabled) => {
  for (const tab of await chrome.tabs.query({url: 'https://*/*'})) {
    try {
      await chrome.scripting.executeScript({
        target: {tabId: tab.id},
        world: 'MAIN',
        func: (on) => {
          document.documentElement.toggleAttribute('data-foxium-no-pip', !on);
        },
        args: [enabled],
      });
      if (enabled) {
        await chrome.scripting.executeScript(
            {target: {tabId: tab.id}, world: 'MAIN', files: ['pip.js']});
      }
    } catch {}
  }
};

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.autoPip) {
    const enabled = changes.autoPip.newValue !== false;
    syncPipScript(enabled).then(() => updatePipTabs(enabled));
  }
});

// Temporary mutes ------------------------------------------------------------

const pruneMutes = () => {
  chrome.storage.local.get(
      {mutedWords: [], mutedAccounts: [], muteExpiry: {}}, (stored) => {
        const changes = foxiumSettings.pruned(stored);
        if (changes) {
          chrome.storage.local.set(changes);
        }
      });
};
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'foxium-prune-mutes') {
    pruneMutes();
  }
});

// Registered scripts can be lost when the browser updates, so register them
// again whenever the browser starts.
const restore = () => {
  chrome.storage.local.get({darkSites: [], autoPip: true}, ({darkSites, autoPip}) => {
    syncDarkModeScripts(darkSites);
    syncPipScript(autoPip);
  });
  chrome.alarms.create('foxium-prune-mutes', {periodInMinutes: 15});
  pruneMutes();
};
chrome.runtime.onStartup.addListener(restore);
chrome.runtime.onInstalled.addListener(restore);
