// Copyright 2026 The Helium Authors
// You can use, redistribute, and/or modify this source code under
// the terms of the GPL-3.0 license that can be found in the LICENSE file.

// Hides posts, videos and comments that mention a muted word on YouTube,
// Reddit and X. A hidden item either collapses into a one-line note (which
// shows it again when clicked) or disappears completely, depending on the
// "Show a note" setting. Pages are only marked with attributes and styled
// with a stylesheet, so the sites' own scripts keep working.

(() => {
  const SITES = {
    youtube: {
      host: /(^|\.)youtube\.com$/,
      items: [
        'ytd-rich-item-renderer', 'ytd-video-renderer',
        'ytd-compact-video-renderer', 'ytd-grid-video-renderer',
        'ytd-playlist-renderer', 'ytd-radio-renderer',
        'ytd-compact-radio-renderer', 'ytd-compact-playlist-renderer',
        'ytd-reel-item-renderer', 'ytd-channel-renderer',
        'ytd-comment-thread-renderer', 'ytd-post-renderer',
        'ytd-backstage-post-thread-renderer', 'yt-lockup-view-model',
        'ytm-shorts-lockup-view-model', 'ytm-shorts-lockup-view-model-v2',
        // m.youtube.com
        'ytm-rich-item-renderer', 'ytm-video-with-context-renderer',
        'ytm-compact-video-renderer', 'ytm-comment-thread-renderer',
      ],
      container: (item) => item,
      text: (item) => item.textContent,
      accounts: (item) => [
        ...linkHandles(item, /^\/(@[^/?#]+)/),
        ...linkHandles(item, /^\/channel\/([^/?#]+)/),
        ...names(item, 'ytd-channel-name a, ytd-channel-name #text, ' +
                       '#author-text, ' +
                       '.yt-content-metadata-view-model__metadata-row:first-child ' +
                       '.yt-core-attributed-string'),
      ],
    },
    reddit: {
      host: /(^|\.)reddit\.com$/,
      items: [
        'shreddit-post', 'shreddit-comment',
        // old.reddit.com
        '.thing.link', '.thing.comment',
      ],
      // In feeds a post sits in an <article>, with a separator after it.
      container: (item) =>
          item.localName === 'shreddit-post' &&
                  item.parentElement?.localName === 'article' ?
              item.parentElement :
              item,
      text: (item) => {
        if (item.localName === 'shreddit-post') {
          return [
            item.getAttribute('post-title'),
            item.getAttribute('subreddit-prefixed-name'),
            item.getAttribute('author'),
            item.textContent,
          ].join('\n');
        }
        if (item.localName === 'shreddit-comment') {
          // Only the comment itself: its replies are checked on their own.
          const own = item.querySelector(':scope > [slot="comment"]');
          return [item.getAttribute('author'), own?.textContent].join('\n');
        }
        if (item.classList.contains('comment')) {
          const own = item.querySelector(':scope > .entry');
          return own?.textContent;
        }
        return item.textContent;
      },
      accounts: (item) => {
        const subreddit = item.getAttribute('subreddit-prefixed-name') ||
            (item.dataset.subreddit ? `r/${item.dataset.subreddit}` : '');
        const author = item.getAttribute('author') || item.dataset.author;
        return [subreddit, author && `u/${author}`].filter(Boolean)
            .map((id) => id.toLowerCase());
      },
    },
    x: {
      host: /(^|\.)(x|twitter)\.com$/,
      // X's newer design (from December 2026) has no data-testid attributes;
      // a post is just an <article>. The older design has
      // article[data-testid="tweet"], which this covers too.
      items: ['article', '[data-testid="trend"]'],
      // The timeline is a list of cells; hiding the whole cell closes the gap.
      container: (item) => item.closest('[data-testid="cellInnerDiv"]') ||
          timelineCell(item),
      text: (item) => item.textContent,
      accounts: (item) => {
        // The author's handle is in the post's own status link; the display
        // name is the first line of the post.
        const handles = linkHandles(item, /^\/([A-Za-z0-9_]{1,15})\/status\/\d+/)
                            .map((h) => '@' + h);
        const profile = item.querySelector('a[href^="/"][role="link"]');
        const match = profile?.getAttribute('href').match(/^\/([A-Za-z0-9_]{1,15})$/);
        if (match) {
          handles.push('@' + match[1].toLowerCase());
        }
        const firstLine = (item.innerText || '').split('\n')
                              .find((line) => line.trim());
        if (firstLine) {
          handles.push('name:' + foxiumMatcher.fold(firstLine.trim()));
        }
        return handles;
      },
    },
  };

  // Accounts are compared lowercase: "@name", "r/name", "u/name", and
  // "name:display name" for names shown on the page.
  function linkHandles(item, pattern) {
    const handles = new Set();
    for (const link of item.querySelectorAll('a[href]')) {
      const match = link.getAttribute('href').match(pattern);
      if (match) {
        handles.add(decodeURIComponent(match[1]).toLowerCase());
      }
    }
    return [...handles];
  }
  function names(item, selector) {
    return Array.from(item.querySelectorAll(selector),
                      (el) => 'name:' + foxiumMatcher.fold(el.textContent.trim()))
        .filter((name) => name !== 'name:');
  }

  // Without test IDs to go by, a post's cell in the timeline is the outermost
  // wrapper that holds nothing but the post. Stops at landmarks and lists so it
  // can't take a whole timeline with it.
  function timelineCell(item) {
    let cell = item;
    for (let depth = 0; depth < 4; depth++) {
      const parent = cell.parentElement;
      if (!parent || parent.childElementCount !== 1 ||
          parent.matches('main, section, nav, aside, body, ' +
                         '[role="main"], [role="region"], [role="list"], ' +
                         '[role="feed"], [aria-label]')) {
        break;
      }
      cell = parent;
    }
    return cell;
  }

  const siteKey = Object.keys(SITES).find(
      (key) => SITES[key].host.test(location.hostname));
  if (!siteKey) {
    return;
  }
  const site = SITES[siteKey];
  const itemSelector = site.items.join(',');

  const MARK = 'data-foxium-muted';
  const SHOWN = 'data-foxium-shown';
  const NO_NOTE = 'data-foxium-no-note';

  const STYLE = `
    [${MARK}]:not([${SHOWN}]) > * { display: none !important; }
    [${MARK}]:not([${SHOWN}])::before {
      content: "Hidden by Foxium · muted “" attr(${MARK}) "” · Show";
      display: block !important;
      box-sizing: border-box;
      margin: 4px 0;
      padding: 6px 12px;
      border-radius: 8px;
      background: rgba(128, 128, 128, 0.12);
      color: rgba(128, 128, 128, 0.95);
      font: 12px/1.5 system-ui, sans-serif;
      cursor: pointer;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    html[${NO_NOTE}] [${MARK}]:not([${SHOWN}]) { display: none !important; }
    html[${NO_NOTE}] article[${MARK}]:not([${SHOWN}]) + hr {
      display: none !important;
    }
  `;

  let settings = {
    mutedWords: [],
    mutedAccounts: [],
    muteExpiry: {},
    muteSites: {youtube: true, reddit: true, x: true},
    showNotice: true,
  };
  let matches = () => null;
  // Muted accounts, as the ids that site.accounts() returns, mapped to how
  // the user wrote them.
  let mutedAccounts = new Map();
  // The text each container was last checked with, so unchanged items are
  // skipped. Sites reuse elements for new content, so text is compared.
  const checked = new WeakMap();

  const enabled = () =>
      ((settings.mutedWords || []).length > 0 || mutedAccounts.size > 0) &&
      (settings.muteSites || {})[siteKey] !== false;

  const addStyle = () => {
    if (document.getElementById('foxium-mute-style')) {
      return;
    }
    const style = document.createElement('style');
    style.id = 'foxium-mute-style';
    style.textContent = STYLE;
    (document.head || document.documentElement).appendChild(style);
  };

  const unmark = (container) => {
    container.removeAttribute(MARK);
    container.removeAttribute(SHOWN);
  };

  const scan = () => {
    const active = enabled();
    if (active) {
      addStyle();
    }
    document.documentElement.toggleAttribute(NO_NOTE, !settings.showNotice);

    const seen = new Set();
    for (const item of document.querySelectorAll(itemSelector)) {
      // Nested items (a video card inside a grid item) are handled through
      // the outermost one.
      if (item.parentElement?.closest(itemSelector) &&
          !item.matches('shreddit-comment, .thing.comment')) {
        continue;
      }
      const container = site.container(item);
      if (seen.has(container)) {
        continue;
      }
      seen.add(container);

      if (!active) {
        if (container.hasAttribute(MARK)) {
          unmark(container);
        }
        checked.delete(container);
        continue;
      }

      const text = site.text(item) || '';
      if (checked.get(container) === text) {
        continue;
      }
      checked.set(container, text);
      const word = mutedAccount(item) || matches(text);
      if (word) {
        if (container.getAttribute(MARK) !== word) {
          container.removeAttribute(SHOWN);
          container.setAttribute(MARK, word);
        }
      } else if (container.hasAttribute(MARK)) {
        unmark(container);
      }
    }
  };

  let scheduled = false;
  const scheduleScan = () => {
    if (scheduled) {
      return;
    }
    scheduled = true;
    setTimeout(() => {
      scheduled = false;
      scan();
    }, 150);
  };

  // Which ids an entry of the muted accounts list stands for. "@tamara" is a
  // handle on X or YouTube, "r/" a subreddit and "u/" a Reddit user; a bare
  // name stands for all of those, and for an account's display name.
  const accountIds = (entry) => {
    let id = entry.trim();
    const url = id.match(/^(?:https?:\/\/)?(?:www\.|m\.)?(?:x\.com|twitter\.com|youtube\.com|reddit\.com)\/(.+?)\/?$/i);
    if (url) {
      id = url[1].startsWith('@') || /^(r|u|user)\//i.test(url[1]) ||
              url[1].startsWith('channel/') ?
          url[1].replace(/^user\//i, 'u/').replace(/^channel\//, '') :
          '@' + url[1];
    }
    id = id.replace(/^\//, '');
    const lower = id.toLowerCase();
    if (/^(@|r\/|u\/)/.test(lower)) {
      return [lower];
    }
    return [`@${lower}`, `r/${lower}`, `u/${lower}`, lower,
            'name:' + foxiumMatcher.fold(id)];
  };

  const mutedAccount = (item) => {
    if (!mutedAccounts.size || !site.accounts) {
      return null;
    }
    for (const id of site.accounts(item)) {
      if (mutedAccounts.has(id)) {
        return mutedAccounts.get(id);
      }
    }
    return null;
  };

  let expiryTimer = null;
  const applySettings = (stored) => {
    settings = {...settings, ...stored};
    // Temporary mutes that ran out no longer count, and the next one to run
    // out applies the settings again when it does.
    const {active, nextExpiry} = foxiumSettings;
    const expiry = settings.muteExpiry || {};
    matches = foxiumMatcher.compile(active(settings.mutedWords, 'w', expiry));
    clearTimeout(expiryTimer);
    const next = nextExpiry(expiry);
    if (next) {
      expiryTimer = setTimeout(() => applySettings({}),
                               Math.min(next - Date.now() + 1000, 2 ** 31 - 1));
    }
    mutedAccounts = new Map();
    for (const entry of active(settings.mutedAccounts, 'a', expiry)) {
      for (const id of accountIds(entry)) {
        mutedAccounts.set(id, entry);
      }
    }
    // Settings changed, so everything is checked again.
    for (const container of document.querySelectorAll(`[${MARK}]`)) {
      checked.delete(container);
    }
    for (const item of document.querySelectorAll(itemSelector)) {
      checked.delete(site.container(item));
    }
    scheduleScan();
  };

  // Clicking a note shows the item. The note is the container's ::before, so
  // a click on it targets the container itself.
  document.addEventListener('click', (event) => {
    const target = event.target;
    if (target instanceof Element && target.hasAttribute(MARK) &&
        !target.hasAttribute(SHOWN)) {
      event.preventDefault();
      event.stopImmediatePropagation();
      target.setAttribute(SHOWN, '');
    }
  }, true);

  chrome.storage.local.get(Object.keys(settings), applySettings);
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') {
      return;
    }
    const updated = {};
    for (const [key, {newValue}] of Object.entries(changes)) {
      if (key in settings) {
        updated[key] = newValue;
      }
    }
    if (Object.keys(updated).length) {
      applySettings(updated);
    }
  });

  new MutationObserver(scheduleScan).observe(document.documentElement, {
    childList: true,
    subtree: true,
    characterData: true,
  });
})();
