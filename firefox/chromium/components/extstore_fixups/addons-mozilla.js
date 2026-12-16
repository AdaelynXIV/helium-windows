// Copyright 2026 The Helium Authors
// You can use, redistribute, and/or modify this source code under
// the terms of the GPL-3.0 license that can be found in the LICENSE file.

// On addons.mozilla.org, turns the "Download Firefox" button of an extension
// into an "Add to Foxium" button. It links to the add-on's .xpi file, which
// Helium converts and offers to install when the download finishes.
// Also hides the banner telling visitors that they need Firefox.

(() => {
  // A stylesheet rather than DOM changes, so the site's framework, which owns
  // the banner's nodes, keeps working. Re-added if the page drops it.
  const hideFirefoxBanner = () => {
    if (document.getElementById('helium-amo-fixups')) {
      return;
    }
    const style = document.createElement('style');
    style.id = 'helium-amo-fixups';
    style.textContent =
        '.GetFirefoxBanner, #GetFirefoxBanner-notice { display: none !important; }';
    (document.head || document.documentElement).appendChild(style);
  };

  const XPI_LINK_SELECTOR = 'a[href*="/firefox/downloads/file/"][href$=".xpi"]';
  const FIREFOX_HOSTS = new Set(['firefox.com', 'www.firefox.com',
                                 'mozilla.org', 'www.mozilla.org']);

  // Themes, dictionaries and language packs can't be converted, so only
  // extensions get the button.
  const addonTypes = new Map();
  const isExtension = (slug) => {
    if (!addonTypes.has(slug)) {
      addonTypes.set(
          slug,
          fetch(`/api/v5/addons/addon/${encodeURIComponent(slug)}/`,
                {credentials: 'omit'})
              .then((response) => response.ok ? response.json() : null)
              .then((addon) => addon?.type === 'extension')
              .catch(() => false));
    }
    return addonTypes.get(slug);
  };

  const isGetFirefoxLink = (link) => {
    try {
      return FIREFOX_HOSTS.has(new URL(link.href).hostname);
    } catch {
      return false;
    }
  };

  // Keeps the site's own click handler, which may cancel the navigation, from
  // seeing clicks on the converted button.
  const stopPropagation = (event) => event.stopPropagation();

  // The site's framework owns the button's nodes, so only text is changed,
  // never which nodes exist.
  const setLabel = (element, label) => {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    let labelled = false;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.nodeValue.trim()) {
        continue;
      }
      node.nodeValue = labelled ? '' : label;
      labelled = true;
    }
  };

  const update = async () => {
    hideFirefoxBanner();
    const slug = location.pathname.match(/\/addon\/([^/]+)/)?.[1];
    const xpiLink = document.querySelector(XPI_LINK_SELECTOR);
    if (!slug || !xpiLink) {
      return;
    }

    // The button sits next to the file link, possibly in a wrapper of its own.
    let button = null;
    for (let scope = xpiLink.parentElement, depth = 0; scope && !button && depth < 3;
         scope = scope.parentElement, depth++) {
      button = Array.from(scope.querySelectorAll('a')).find(isGetFirefoxLink);
    }
    if (!button || !(await isExtension(slug))) {
      return;
    }

    // The page re-renders on navigation, so check every time.
    if (button.href !== xpiLink.href) {
      button.href = xpiLink.href;
      button.removeAttribute('target');
      setLabel(button, 'Add to Foxium');
      button.removeEventListener('click', stopPropagation);
      button.addEventListener('click', stopPropagation);
    }
    xpiLink.hidden = true;
  };

  let scheduled = false;
  const scheduleUpdate = () => {
    if (scheduled) {
      return;
    }
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      update();
    });
  };

  scheduleUpdate();
  new MutationObserver(scheduleUpdate)
      .observe(document.documentElement, {childList: true, subtree: true});
})();
