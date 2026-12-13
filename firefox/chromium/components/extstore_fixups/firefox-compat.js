// Copyright 2026 The Helium Authors
// You can use, redistribute, and/or modify this source code under
// the terms of the GPL-3.0 license that can be found in the LICENSE file.

// Fills in Firefox WebExtension APIs that Chromium lacks or names differently.
// Helium appends this to Mozilla's webextension-polyfill in converted Firefox
// add-ons, so it runs in every context the add-on has: background pages and
// workers, extension pages and content scripts.

(() => {
  'use strict';

  const {browser, chrome} = globalThis;
  if (!browser || !chrome) {
    return;
  }

  // Sets target[name] unless the add-on's context already has it.
  const fill = (target, name, value) => {
    try {
      if (target && target[name] === undefined) {
        target[name] = value;
      }
    } catch {
      // Some namespaces are read-only in some contexts; leave them alone.
    }
  };

  // An event that never fires, for Firefox events Chromium doesn't have, so
  // that add-ons calling addListener() on them don't throw.
  const silentEvent = () => ({
    addListener() {},
    removeListener() {},
    hasListener() {
      return false;
    },
  });

  // Add-ons use runtime.getBrowserInfo() to tell browsers apart.
  if (browser.runtime) {
    fill(browser.runtime, 'getBrowserInfo', async () => {
      const version = navigator.userAgent.match(/Chrome\/([\d.]+)/)?.[1] ?? '';
      return {name: 'Helium', vendor: 'Helium', version, buildID: ''};
    });
  }

  if (browser.extension && browser.runtime?.getURL) {
    fill(browser.extension, 'getURL', (path) => browser.runtime.getURL(path));
  }

  // Chromium allows one toolbar action, so a Firefox page action is either
  // turned into the action or dropped in favour of it. Either way, calls to
  // pageAction go to the action, and show() and hide() have no effect.
  const action = browser.action ?? browser.browserAction;
  if (action) {
    fill(browser, 'browserAction', action);
    fill(browser, 'pageAction', {
      onClicked: action.onClicked,
      show: async () => {},
      hide: async () => {},
      isShown: async () => true,
      getTitle: (...args) => action.getTitle(...args),
      setTitle: (...args) => action.setTitle(...args),
      setIcon: (...args) => action.setIcon(...args),
      getPopup: (...args) => action.getPopup(...args),
      setPopup: (...args) => action.setPopup(...args),
    });
  }

  // Firefox's menus API is a superset of Chromium's contextMenus.
  if (chrome.contextMenus && browser.contextMenus) {
    const menus = browser.contextMenus;
    fill(browser, 'menus', menus);
    fill(menus, 'onShown', silentEvent());
    fill(menus, 'onHidden', silentEvent());
    fill(menus, 'refresh', async () => {});
    fill(menus, 'overrideContext', () => {});

    const chromiumContexts = new Set([
      'all', 'page', 'frame', 'selection', 'link', 'editable', 'image',
      'video', 'audio', 'launcher', 'browser_action', 'page_action', 'action',
    ]);
    const hasAction = Boolean(chrome.action);

    // Chromium rejects menu items with Firefox-only properties or contexts.
    const toChromium = (properties) => {
      if (!properties || typeof properties !== 'object') {
        return properties;
      }
      const converted = {...properties};
      delete converted.icons;
      delete converted.command;
      delete converted.viewTypes;
      if (Array.isArray(converted.contexts)) {
        converted.contexts = converted.contexts
            .map((context) => hasAction && (context === 'browser_action' ||
                                            context === 'page_action') ?
                     'action' :
                     context)
            .filter((context) => chromiumContexts.has(context));
        if (!converted.contexts.length) {
          return null;
        }
      }
      return converted;
    };

    const create = chrome.contextMenus.create.bind(chrome.contextMenus);
    menus.create = (properties, callback) => {
      const converted = toChromium(properties);
      if (!converted) {
        // The item only appears in places Chromium doesn't have.
        return properties?.id;
      }
      return create(converted, callback);
    };
  }

  // Firefox sidebars become Chromium side panels (Manifest V3 only).
  if (chrome.sidePanel && chrome.windows) {
    const currentWindow = {windowId: chrome.windows.WINDOW_ID_CURRENT};
    fill(browser, 'sidebarAction', {
      // Called synchronously so the user gesture that sidePanel.open() needs
      // isn't lost.
      open: () => chrome.sidePanel.open(currentWindow),
      toggle: () => chrome.sidePanel.open(currentWindow),
      close: async () => chrome.sidePanel.close?.(currentWindow),
      isOpen: async () => false,
      setPanel: async ({panel, tabId} = {}) => chrome.sidePanel.setOptions(
          tabId === undefined ? {path: panel} : {path: panel, tabId}),
      getPanel: async ({tabId} = {}) =>
          (await chrome.sidePanel.getOptions(
               tabId === undefined ? {} : {tabId}))
              .path,
      setTitle: async () => {},
      getTitle: async () => '',
      setIcon: async () => {},
    });
  }
})();
