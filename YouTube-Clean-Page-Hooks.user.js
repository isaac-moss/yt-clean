// ==UserScript==
// @name         YouTube Clean - Page Hooks (iOS)
// @description  Removes ad data before YouTube's player sees it, and stops YouTube switching a normal video back into the Shorts player
// @version      1.0
// @match        https://m.youtube.com/*
// @match        https://www.youtube.com/*
// @exclude      https://www.youtube.com/embed/*
// @run-at       document-start
// @inject-into  page
// @noframes
// @updateURL    https://raw.githubusercontent.com/isaac-moss/yt-clean/main/YouTube-Clean-Page-Hooks.user.js
// @downloadURL  https://raw.githubusercontent.com/isaac-moss/yt-clean/main/YouTube-Clean-Page-Hooks.user.js
// ==/UserScript==

(() => {
  'use strict';
  if (window.__ytCleanPageLoaded) return;
  window.__ytCleanPageLoaded = true;

  const CONFIG = {
    adBlock: true,
    keepShortsInNormalPlayer: true,
  };

  // ─── Strip ad data from YouTube's player responses ─────────────────────
  if (CONFIG.adBlock) {
    const AD_KEYS = ['adPlacements', 'adSlots', 'playerAds', 'adBreakHeartbeatParams'];
    const strip = (o) => {
      for (const k of AD_KEYS) if (k in o) delete o[k];
    };
    const prune = (o) => {
      try {
        if (o && typeof o === 'object') {
          strip(o);
          if (o.playerResponse && typeof o.playerResponse === 'object') strip(o.playerResponse);
          if (Array.isArray(o)) {
            for (const x of o) if (x && x.playerResponse) strip(x.playerResponse);
          }
        }
      } catch (_) { /* ignore */ }
      return o;
    };

    const origParse = JSON.parse;
    JSON.parse = function () {
      return prune(origParse.apply(this, arguments));
    };

    const origJson = Response.prototype.json;
    Response.prototype.json = function () {
      return origJson.apply(this, arguments).then(prune);
    };

    try {
      let initial;
      Object.defineProperty(window, 'ytInitialPlayerResponse', {
        configurable: true,
        get: () => initial,
        set: (v) => { initial = prune(v); },
      });
    } catch (_) { /* ignore */ }
  }

  // ─── Don't let YouTube flip /watch?v=ID into /shorts/ID ────────────────
  if (CONFIG.keepShortsInNormalPlayer) {
    const watchingId = () => (location.pathname === '/watch' ? new URLSearchParams(location.search).get('v') : null);
    for (const fn of ['pushState', 'replaceState']) {
      const orig = history[fn];
      history[fn] = function (state, title, url) {
        try {
          if (url != null) {
            const m = /^\/shorts\/([\w-]{6,})/.exec(new URL(url, location.href).pathname);
            if (m && m[1] === watchingId()) return undefined;
          }
        } catch (_) { /* ignore */ }
        return orig.apply(this, arguments);
      };
    }
  }
})();
