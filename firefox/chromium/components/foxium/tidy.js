// Copyright 2026 The Helium Authors
// You can use, redistribute, and/or modify this source code under
// the terms of the GPL-3.0 license that can be found in the LICENSE file.

// Optional clean-ups for YouTube and X, each switched on in Foxium settings:
//
// YouTube: hide Shorts, don't autoplay the next video, and show dislike
// counts (estimates from Return YouTube Dislike).
// X: hide ads, hide "Who to follow" and trends, and open the home timeline on
// "Following" rather than "For you".
//
// Like muting, this only adds a stylesheet and marks elements with
// attributes, so the sites keep working when a switch is turned off.

(() => {
  const isYouTube = /(^|\.)youtube\.com$/.test(location.hostname);
  const isX = /(^|\.)(x|twitter)\.com$/.test(location.hostname);
  if (!isYouTube && !isX) {
    return;
  }

  const HIDE = 'data-foxium-tidy';

  let settings = {
    ytHideShorts: false,
    ytNoAutoplay: false,
    ytDislikes: false,
    xHideAds: false,
    xHideSuggestions: false,
    xFollowingTab: false,
  };

  // Each switch turns on a class on <html>, which these rules depend on.
  const STYLE = `
    html.foxium-yt-shorts :is(
        ytd-reel-shelf-renderer,
        ytd-rich-shelf-renderer[is-shorts],
        ytd-rich-section-renderer:has(ytd-rich-shelf-renderer[is-shorts]),
        ytd-rich-section-renderer:has(ytm-shorts-lockup-view-model),
        ytd-rich-section-renderer:has(ytm-shorts-lockup-view-model-v2),
        grid-shelf-view-model:has(ytm-shorts-lockup-view-model),
        grid-shelf-view-model:has(ytm-shorts-lockup-view-model-v2),
        ytd-rich-item-renderer:has(a[href^="/shorts/"]),
        ytd-video-renderer:has(a[href^="/shorts/"]),
        ytd-compact-video-renderer:has(a[href^="/shorts/"]),
        yt-lockup-view-model:has(a[href^="/shorts/"]),
        ytd-guide-entry-renderer:has(a[title="Shorts"]),
        ytd-mini-guide-entry-renderer[aria-label="Shorts"],
        yt-chip-cloud-chip-renderer:has([title="Shorts"]),
        ytm-pivot-bar-item-renderer:has(.pivot-shorts)) {
      display: none !important;
    }
    html.foxium-x-ads [${HIDE}="ad"],
    html.foxium-x-suggestions [${HIDE}="suggestion"] {
      display: none !important;
    }
    .foxium-dislikes {
      margin-left: 6px;
      font-weight: 500;
    }
  `;

  const addStyle = () => {
    if (document.getElementById('foxium-tidy-style')) {
      return;
    }
    const style = document.createElement('style');
    style.id = 'foxium-tidy-style';
    style.textContent = STYLE;
    (document.head || document.documentElement).appendChild(style);
  };

  const applyClasses = () => {
    const root = document.documentElement;
    root.classList.toggle('foxium-yt-shorts', isYouTube && settings.ytHideShorts);
    root.classList.toggle('foxium-x-ads', isX && settings.xHideAds);
    root.classList.toggle('foxium-x-suggestions',
                          isX && settings.xHideSuggestions);
  };

  // YouTube ------------------------------------------------------------------

  // Turns the player's autoplay switch off. YouTube remembers it, so this
  // only has to happen once; it is checked again on every page in case it was
  // turned back on.
  const disableAutoplay = () => {
    const toggle = document.querySelector(
        '.ytp-autonav-toggle-button[aria-checked="true"]');
    toggle?.closest('button, .ytp-button')?.click();
  };

  const formatCount = (n) => {
    if (n >= 1e9) return (n / 1e9).toFixed(n >= 1e10 ? 0 : 1) + 'B';
    if (n >= 1e6) return (n / 1e6).toFixed(n >= 1e7 ? 0 : 1) + 'M';
    if (n >= 1e3) return (n / 1e3).toFixed(n >= 1e4 ? 0 : 1) + 'K';
    return String(n);
  };

  let dislikeVideo = null;
  let dislikeText = null;
  const currentVideoId = () => {
    const url = new URL(location.href);
    if (url.pathname === '/watch') {
      return url.searchParams.get('v');
    }
    return url.pathname.match(/^\/shorts\/([\w-]{11})/)?.[1] || null;
  };

  const showDislikes = () => {
    const id = currentVideoId();
    const button = document.querySelector(
        'ytd-watch-metadata dislike-button-view-model button, ' +
        '#segmented-dislike-button button, ' +
        'ytd-menu-renderer #top-level-buttons-computed ' +
        'segmented-like-dislike-button-view-model dislike-button-view-model button');
    if (!id || !button) {
      return;
    }
    if (id !== dislikeVideo) {
      dislikeVideo = id;
      dislikeText = null;
      chrome.runtime.sendMessage({type: 'foxium-dislikes', videoId: id},
                                 (response) => {
                                   if (chrome.runtime.lastError ||
                                       dislikeVideo !== id ||
                                       typeof response?.dislikes !== 'number') {
                                     return;
                                   }
                                   dislikeText = formatCount(response.dislikes);
                                   showDislikes();
                                 });
    }
    if (dislikeText === null) {
      return;
    }
    let label = button.querySelector('.foxium-dislikes');
    if (!label) {
      label = document.createElement('span');
      label.className = 'foxium-dislikes';
      label.title = 'Estimated dislikes, from Return YouTube Dislike';
      button.append(label);
    }
    if (label.textContent !== dislikeText) {
      label.textContent = dislikeText;
    }
  };

  const removeDislikes = () => {
    for (const label of document.querySelectorAll('.foxium-dislikes')) {
      label.remove();
    }
    dislikeVideo = null;
  };

  // X ------------------------------------------------------------------------

  const AD_LABELS = new Set(['Ad', 'Promoted']);
  const SUGGESTION_HEADINGS = new Set([
    'Who to follow', 'You might like', 'Relevant people',
    "What's happening", 'What’s happening', 'Trends for you', 'Trending now',
    'Trending', 'Today’s News', "Today's News",
  ]);

  // The cell of the timeline that holds `element` (see mute.js).
  const cellOf = (element) => {
    const cell = element.closest('[data-testid="cellInnerDiv"]');
    if (cell) {
      return cell;
    }
    let current = element;
    for (let depth = 0; depth < 4; depth++) {
      const parent = current.parentElement;
      if (!parent || parent.childElementCount !== 1 ||
          parent.matches('main, section, nav, aside, body, [role="main"], ' +
                         '[role="region"], [role="list"], [aria-label]')) {
        break;
      }
      current = parent;
    }
    return current;
  };

  const tidyX = () => {
    if (settings.xHideAds) {
      for (const post of document.querySelectorAll('article')) {
        if (post.querySelector('[data-testid="placementTracking"]') ||
            Array.from(post.querySelectorAll('span'))
                .some((span) => span.childElementCount === 0 &&
                                AD_LABELS.has(span.textContent.trim()))) {
          cellOf(post).setAttribute(HIDE, 'ad');
        }
      }
      for (const tracker of document.querySelectorAll(
               '[data-testid="placementTracking"]')) {
        cellOf(tracker).setAttribute(HIDE, 'ad');
      }
    }
    // The Explore page is all trends, so it is left alone.
    if (settings.xHideSuggestions && !location.pathname.startsWith('/explore')) {
      for (const heading of document.querySelectorAll(
               'h2, h3, [role="heading"]')) {
        if (!SUGGESTION_HEADINGS.has(heading.textContent.trim())) {
          continue;
        }
        // In the sidebar a suggestion box is a <section> or an <aside>; in
        // the timeline it is a heading cell followed by account cells, which
        // X ends with a "Show more" cell.
        const box = heading.closest(
            'aside, section, [aria-label="Who to follow"], ' +
            '[aria-label^="Timeline: Trending"]');
        if (box && !box.matches('main, [role="main"]') &&
            !box.querySelector('article')) {
          box.setAttribute(HIDE, 'suggestion');
          continue;
        }
        let cell = cellOf(heading);
        cell.setAttribute(HIDE, 'suggestion');
        for (let next = cell.nextElementSibling, i = 0; next && i < 8;
             next = next.nextElementSibling, i++) {
          if (next.querySelector('article')) {
            break;
          }
          next.setAttribute(HIDE, 'suggestion');
          if (/^Show more$/.test(next.textContent.trim())) {
            break;
          }
        }
      }
    }
    if (settings.xFollowingTab && location.pathname === '/home' &&
        !followingChosen) {
      const tab = Array.from(document.querySelectorAll('[role="tab"]'))
                      .find((t) => t.textContent.trim() === 'Following');
      if (tab) {
        followingChosen = true;
        if (tab.getAttribute('aria-selected') !== 'true') {
          tab.click();
        }
      }
    }
  };
  // Switched once per visit to the home timeline, so choosing "For you"
  // afterwards sticks.
  let followingChosen = false;
  let lastPath = location.pathname;

  const clearX = (kind) => {
    for (const el of document.querySelectorAll(`[${HIDE}="${kind}"]`)) {
      el.removeAttribute(HIDE);
    }
  };

  // ---------------------------------------------------------------------------

  const update = () => {
    addStyle();
    applyClasses();
    if (isYouTube) {
      if (settings.ytNoAutoplay) {
        disableAutoplay();
      }
      if (settings.ytDislikes) {
        showDislikes();
      }
    }
    if (isX) {
      if (location.pathname !== lastPath) {
        lastPath = location.pathname;
        followingChosen = false;
      }
      tidyX();
    }
  };

  let scheduled = false;
  const scheduleUpdate = () => {
    if (scheduled) {
      return;
    }
    scheduled = true;
    setTimeout(() => {
      scheduled = false;
      update();
    }, 200);
  };

  const applySettings = (stored, changed) => {
    settings = {...settings, ...stored};
    if (changed) {
      if (!settings.ytDislikes) removeDislikes();
      if (!settings.xHideAds) clearX('ad');
      if (!settings.xHideSuggestions) clearX('suggestion');
    }
    scheduleUpdate();
  };

  chrome.storage.local.get(Object.keys(settings),
                           (stored) => applySettings(stored, false));
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') {
      return;
    }
    const updated = {};
    for (const key of Object.keys(settings)) {
      if (key in changes) {
        updated[key] = changes[key].newValue ?? false;
      }
    }
    if (Object.keys(updated).length) {
      applySettings(updated, true);
    }
  });

  new MutationObserver(scheduleUpdate).observe(document.documentElement, {
    childList: true,
    subtree: true,
  });
})();
