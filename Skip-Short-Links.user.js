// ==UserScript==
// @name         Skip Short Links (iOS)
// @namespace    io.github.isaac-moss.yt-clean
// @version      1.0
// @description  Links to youtu.be go straight to youtube.com/watch on every site, skipping the youtu.be redirect (which often never loads on iOS). Also drops YouTube's si= share tracking.
// @match        *://*/*
// @run-at       document-start
// @inject-into  content
// @grant        none
// @downloadURL  https://raw.githubusercontent.com/isaac-moss/yt-clean/main/Skip-Short-Links.user.js
// @updateURL    https://raw.githubusercontent.com/isaac-moss/yt-clean/main/Skip-Short-Links.user.js
// ==/UserScript==

// Runs in wBlock's content world (the DOM is shared), so pages with a strict CSP don't stop it.
// Links are rewritten when touched/clicked (before the page or Safari follows them) and as they
// are drawn (so long-press previews and copied links show the real address too).
// If a youtu.be page does manage to load, it is sent on to youtube.com at once.

(function () {
  'use strict';
  if (window.__skipShortLoaded) return;
  window.__skipShortLoaded = true;

  const YT_SHORT = /^https?:\/\/(?:www\.)?youtu\.be\/([A-Za-z0-9_-]{6,})\/?(\?[^#]*)?(#.*)?$/;
  function unYoutuBe(href) {
    const m = typeof href === 'string' && href.match(YT_SHORT);
    if (!m) return null;
    const q = new URLSearchParams(m[2] || '');
    q.delete('si'); q.delete('feature'); q.delete('v');
    const rest = q.toString();
    return 'https://www.youtube.com/watch?v=' + m[1] + (rest ? '&' + rest : '') + (m[3] || '');
  }

  // Landed on youtu.be itself.
  if (location.hostname === 'youtu.be' || location.hostname === 'www.youtu.be') {
    const real = unYoutuBe(location.href);
    if (real) location.replace(real);
    return;
  }

  const SEL = 'a[href*="youtu.be/"]';
  function fix(a) {
    const real = unYoutuBe(a.href);
    if (real) a.href = real;
  }

  for (const ev of ['touchstart', 'mousedown', 'click', 'auxclick', 'contextmenu']) {
    document.addEventListener(ev, (e) => {
      const a = e.target && e.target.closest && e.target.closest(SEL);
      if (a) fix(a);
    }, true);
  }

  // Cheap: only pages that actually contain youtu.be links do any work.
  let queued = false;
  const sweep = () => { queued = false; document.querySelectorAll(SEL).forEach(fix); };
  const obs = new MutationObserver(() => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(sweep);
  });
  const start = () => {
    sweep();
    obs.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['href'] });
  };
  if (document.documentElement) start();
  else document.addEventListener('DOMContentLoaded', start, { once: true });
})();
