// ==UserScript==
// @name         YouTube Clean (iOS)
// @description  Shorts in the normal player, native iOS video controls, and ad skipping. Styling lives in YouTube-Clean.user.css
// @version      3.1
// @match        https://m.youtube.com/*
// @match        https://www.youtube.com/*
// @exclude      https://www.youtube.com/embed/*
// @run-at       document-start
// @inject-into  content
// @grant        none
// @noframes
// @updateURL    https://raw.githubusercontent.com/isaac-moss/yt-clean/main/YouTube-Clean.user.js
// @downloadURL  https://raw.githubusercontent.com/isaac-moss/yt-clean/main/YouTube-Clean.user.js
// ==/UserScript==

// Part of a set of three:
//   YouTube-Clean.user.js             this file (Shorts redirect, native controls, ad skipping)
//   YouTube-Clean-Page-Hooks.user.js  runs inside the page (ad data removal, keeps Shorts in the normal player)
//   YouTube-Clean.user.css            all the styling, including the SponsorBlock skin

(() => {
  'use strict';
  if (window.__ytCleanLoaded) return;
  window.__ytCleanLoaded = true;

  // ─── Settings ──────────────────────────────────────────────────────────
  const CONFIG = {
    adBlock: true,
    shortsRedirect: true,
    // Native iOS controls. Off by default: wBlock's Tube Cleaner already does this,
    // and running both fights over the player. Turn on only if you stop using Tube Cleaner.
    nativePlayer: false,
    // Shows a short confirmation once after each update of this script.
    statusToast: true,
  };

  // ─── Helpers ───────────────────────────────────────────────────────────
  const isWatchPage = () => location.pathname === '/watch';
  const getPlayer = () => document.querySelector('#movie_player') || document.querySelector('.html5-video-player');
  const getVideo = (p = getPlayer()) => (p ? p.querySelector('video') : null);

  // ─── 1. Shorts → normal player ─────────────────────────────────────────
  // When signed in, YouTube sends some /watch links straight back to /shorts. To avoid a
  // loop, each video is only redirected once per 20 seconds; the page hooks script also
  // blocks YouTube's in-page switch back to Shorts.
  const GUARD_KEY = 'ytc-shorts-redirect';
  const shortsId = (url) => {
    const m = /\/shorts\/([\w-]{6,})/.exec(url || '');
    return m ? m[1] : null;
  };
  function recentlyRedirected(id) {
    try {
      const last = JSON.parse(sessionStorage.getItem(GUARD_KEY) || 'null');
      return !!last && last.id === id && Date.now() - last.t < 20000;
    } catch (_) { return false; }
  }
  function goToWatch(id, replace) {
    if (recentlyRedirected(id)) return false;
    try { sessionStorage.setItem(GUARD_KEY, JSON.stringify({ id, t: Date.now() })); } catch (_) { /* ignore */ }
    const url = `${location.origin}/watch?v=${id}`;
    replace ? location.replace(url) : location.assign(url);
    return true;
  }
  function redirectIfShorts() {
    if (!CONFIG.shortsRedirect) return false;
    const id = shortsId(location.pathname);
    return id ? goToWatch(id, true) : false;
  }
  if (redirectIfShorts()) return;

  if (CONFIG.shortsRedirect) {
    document.addEventListener('click', (e) => {
      const a = e.target && e.target.closest && e.target.closest('a[href*="/shorts/"]');
      const id = a && shortsId(a.getAttribute('href'));
      if (!id || recentlyRedirected(id)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      goToWatch(id, false);
    }, true);
  }

  // ─── 2. Ads that still get through: mute, jump to the end, press Skip ──
  let mutedByUs = false;
  let rateByUs = false;
  function handleAds(p, v) {
    if (!CONFIG.adBlock || !p || !v) return;
    const adShowing = p.classList.contains('ad-showing') || p.classList.contains('ad-interrupting');
    if (adShowing) {
      document
        .querySelectorAll('.ytp-ad-skip-button, .ytp-ad-skip-button-modern, .ytp-skip-ad-button, .ytp-ad-skip-button-slot button')
        .forEach((b) => b.click());
      if (!v.muted) { v.muted = true; mutedByUs = true; }
      if (isFinite(v.duration) && v.duration > 0 && v.currentTime < v.duration - 0.2) {
        if (v.playbackRate !== 16) { v.playbackRate = 16; rateByUs = true; }
        v.currentTime = Math.max(v.duration - 0.1, 0);
      }
    } else {
      if (mutedByUs) { v.muted = false; mutedByUs = false; }
      if (rateByUs) { v.playbackRate = 1; rateByUs = false; }
    }
  }

  // ─── 3. Native iOS player controls ─────────────────────────────────────
  function handleNativePlayer(p, v) {
    const on = CONFIG.nativePlayer && isWatchPage() && p && v && !!v.currentSrc;
    document.documentElement.classList.toggle('ytc-native-on', !!on);
    if (!on) return;
    if (!v.controls) v.controls = true;
    if (!v.hasAttribute('playsinline')) v.setAttribute('playsinline', '');
  }

  // ─── Main loop (also catches in-page navigation to a Short) ────────────
  let lastUrl = location.href;
  setInterval(() => {
    if (location.href !== lastUrl) {
      lastUrl = location.href;
      redirectIfShorts();
    }
    const p = getPlayer();
    const v = getVideo(p);
    handleAds(p, v);
    handleNativePlayer(p, v);
  }, 250);

  // ─── Status toast (once per update) ────────────────────────────────────
  // Styled by YouTube-Clean.user.css. A frosted pill at the bottom = both files are working.
  // Plain unstyled text = the script runs but the userstyle isn't loading.
  const VERSION = '3.1';
  if (CONFIG.statusToast) {
    try {
      if (localStorage.getItem('ytc-toast-version') !== VERSION) {
        localStorage.setItem('ytc-toast-version', VERSION);
        const show = () => {
          const t = document.createElement('div');
          t.className = 'ytc-toast';
          t.textContent = `YouTube Clean ${VERSION} is running`;
          document.body.appendChild(t);
          setTimeout(() => t.remove(), 3000);
        };
        document.body ? show() : addEventListener('DOMContentLoaded', show, { once: true });
      }
    } catch (_) { /* ignore */ }
  }
})();
