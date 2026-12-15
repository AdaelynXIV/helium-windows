// Copyright 2026 The Helium Authors
// You can use, redistribute, and/or modify this source code under
// the terms of the GPL-3.0 license that can be found in the LICENSE file.

// Skips sponsor segments (and other chosen kinds of segment) in YouTube
// videos, using segments submitted to SponsorBlock (https://sponsor.ajay.app).
// A segment is skipped when playback reaches its start, not when the viewer
// seeks into the middle of it, and every skip can be undone.

(() => {
  const LABELS = {
    sponsor: 'sponsor',
    selfpromo: 'self-promotion',
    interaction: 'subscribe reminder',
    intro: 'intro',
    outro: 'end cards',
    preview: 'preview',
    music_offtopic: 'non-music section',
    filler: 'filler',
  };

  let settings = {
    sponsorSkip: true,
    sponsorCategories: ['sponsor', 'selfpromo', 'interaction'],
  };
  let videoId = null;
  let segments = [];
  let video = null;
  let lastTime = 0;
  // Segments the viewer chose to watch, by start time.
  const undone = new Set();

  const currentVideoId = () => {
    const url = new URL(location.href);
    if (url.pathname === '/watch') {
      return url.searchParams.get('v');
    }
    const match = url.pathname.match(/^\/(?:embed|live)\/([\w-]{11})/);
    return match ? match[1] : null;
  };

  let toast = null;
  let toastTimer = null;
  const showToast = (segment) => {
    if (!toast) {
      toast = document.createElement('div');
      toast.id = 'foxium-skip-toast';
      toast.setAttribute('role', 'status');
      Object.assign(toast.style, {
        position: 'fixed', left: '24px', bottom: '24px', zIndex: '2147483647',
        display: 'flex', gap: '12px', alignItems: 'center',
        padding: '10px 14px', borderRadius: '10px',
        background: 'rgba(28, 28, 28, 0.92)', color: '#fff',
        font: '13px/1.4 system-ui, sans-serif',
        boxShadow: '0 4px 16px rgba(0, 0, 0, 0.3)',
      });
      document.documentElement.appendChild(toast);
    }
    toast.replaceChildren();
    const label = document.createElement('span');
    label.textContent = `Foxium skipped a ${LABELS[segment.category] ||
                                             'segment'}`;
    const undo = document.createElement('button');
    undo.textContent = 'Undo';
    Object.assign(undo.style, {
      background: 'none', border: 'none', color: '#8ab4f8', cursor: 'pointer',
      font: 'inherit', padding: '0',
    });
    undo.addEventListener('click', () => {
      undone.add(segment.start);
      if (video) {
        video.currentTime = segment.start;
      }
      hideToast();
    });
    toast.append(label, undo);
    toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(hideToast, 5000);
  };
  const hideToast = () => {
    if (toast) {
      toast.hidden = true;
    }
  };

  const isAdPlaying = () =>
      !!document.querySelector('#movie_player.ad-showing, .ad-showing');

  const check = () => {
    if (!video || !settings.sponsorSkip || !segments.length || isAdPlaying()) {
      lastTime = video ? video.currentTime : 0;
      return;
    }
    const time = video.currentTime;
    for (const segment of segments) {
      if (undone.has(segment.start)) {
        continue;
      }
      // Only skip when playback runs into the segment, not after a seek into
      // its middle (lastTime is then far from the segment's start).
      const reached = time >= segment.start && time < segment.end - 0.25 &&
          lastTime <= segment.start + 1;
      if (reached) {
        video.currentTime = segment.end;
        showToast(segment);
        break;
      }
    }
    lastTime = video.currentTime;
  };

  const attachVideo = () => {
    const found = document.querySelector(
        '#movie_player video, video.html5-main-video, video');
    if (found === video) {
      return;
    }
    if (video) {
      video.removeEventListener('timeupdate', check);
      video.removeEventListener('seeked', onSeeked);
    }
    video = found;
    if (video) {
      lastTime = video.currentTime;
      video.addEventListener('timeupdate', check);
      video.addEventListener('seeked', onSeeked);
    }
  };
  // After a seek, playback continues from there, so remember where.
  const onSeeked = () => {
    lastTime = video.currentTime;
  };

  const loadSegments = () => {
    const id = currentVideoId();
    if (id === videoId) {
      return;
    }
    videoId = id;
    segments = [];
    undone.clear();
    hideToast();
    if (!id || !settings.sponsorSkip || !settings.sponsorCategories.length) {
      return;
    }
    chrome.runtime.sendMessage(
        {type: 'foxium-segments', videoId: id,
         categories: settings.sponsorCategories},
        (response) => {
          if (chrome.runtime.lastError || videoId !== id) {
            return;
          }
          segments = (response?.segments || [])
                         .filter((segment) => settings.sponsorCategories
                                                  .includes(segment.category))
                         .sort((a, b) => a.start - b.start);
        });
  };

  const update = () => {
    attachVideo();
    loadSegments();
  };

  chrome.storage.local.get(Object.keys(settings), (stored) => {
    settings = {...settings, ...stored};
    update();
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') {
      return;
    }
    let changed = false;
    for (const key of Object.keys(settings)) {
      if (key in changes) {
        settings[key] = changes[key].newValue ?? settings[key];
        changed = true;
      }
    }
    if (changed) {
      videoId = null;
      update();
    }
  });

  // YouTube changes pages without reloading.
  document.addEventListener('yt-navigate-finish', update);
  setInterval(update, 1000);
})();
