// Copyright 2026 The Helium Authors
// You can use, redistribute, and/or modify this source code under
// the terms of the GPL-3.0 license that can be found in the LICENSE file.

// Runs in the page itself. Tells the browser that this page can go into
// picture-in-picture by itself, which the browser then does when you switch
// away from a tab with a playing video (asking once per site, like it does
// for video calls). A page's own handler, if it sets one later, wins.

(() => {
  if (window.__foxiumPip || !('mediaSession' in navigator) ||
      !document.pictureInPictureEnabled) {
    return;
  }
  window.__foxiumPip = true;

  const playingVideo = () =>
      Array.from(document.querySelectorAll('video'))
          .filter((v) => !v.paused && !v.ended && v.readyState >= 2 &&
                         !v.disablePictureInPicture && v.videoWidth > 0)
          .sort((a, b) => b.clientWidth * b.clientHeight -
                          a.clientWidth * a.clientHeight)[0];

  try {
    navigator.mediaSession.setActionHandler('enterpictureinpicture',
                                            async () => {
      if (document.documentElement.hasAttribute('data-foxium-no-pip') ||
          document.pictureInPictureElement) {
        return;
      }
      await playingVideo()?.requestPictureInPicture();
    });
  } catch {
    // Browsers without automatic picture-in-picture don't know the action.
  }
})();
