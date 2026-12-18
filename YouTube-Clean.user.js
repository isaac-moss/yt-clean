// ==UserScript==
// @name         YouTube Clean (iOS)
// @namespace    io.github.isaac-moss.yt-clean
// @version      4.37
// @description  Liquid Glass + iOS menu look for wBlock Tube Cleaner and SponsorBlock, Shorts in the normal player, extra ad removal
// @match        https://www.youtube.com/*
// @match        https://m.youtube.com/*
// @exclude      https://www.youtube.com/embed*
// @exclude      https://m.youtube.com/embed*
// @run-at       document-start
// @inject-into  page
// @grant        none
// @downloadURL  https://raw.githubusercontent.com/isaac-moss/yt-clean/main/YouTube-Clean.user.js
// @updateURL    https://raw.githubusercontent.com/isaac-moss/yt-clean/main/YouTube-Clean.user.js
// ==/UserScript==

// One file, run inside the page the same way wBlock runs Tube Cleaner.

(() => {
  'use strict';
  // Older copies (2.x/3.x) set __ytCleanLoaded and would make this one quit, so use a new flag
  // and remember whether an old copy got here first.
  if (window.__ytClean4Loaded) return;
  window.__ytClean4Loaded = true;
  let olderCopySeen = !!window.__ytCleanLoaded;

  // ─── Settings ──────────────────────────────────────────────────────────
  const CONFIG = {
    adBlock: true,
    shortsRedirect: true,
    hideShortsShelves: false,
    // Native iOS controls. Off by default: wBlock's Tube Cleaner already does this,
    // and running both fights over the player. Turn on only if you stop using Tube Cleaner.
    nativePlayer: false,
    glassStyles: true,
    // Use Safari's native menu for the quality picker (and leave the panel's dropdowns native).
    nativeMenus: true,
    // Shows a short confirmation once after each update of this script.
    statusToast: true,
    // Mac: the highest quality "Auto" may pick ('4K', '1440p', '1080p', '720p', '480p', ...),
    // or null to leave it to YouTube. Auto is YouTube's adaptive streaming: it picks from your
    // bandwidth and the player's size on screen.
    autoMaxQuality: null,
  };
  const VERSION = '4.37';
  // iPhone/iPad (iPadOS can present as a Mac with touch) vs Safari on the Mac. Everything made
  // for the Mac is scoped to .ytc-mac, so the iOS look and behaviour stay as they are.
  const IS_IOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  // (Re-applied with the styles: at document start there may be no <html> element yet.)
  const tagRoot = () => { const r = document.documentElement; if (r && !r.classList.contains(IS_IOS ? 'ytc-ios' : 'ytc-mac')) r.classList.add(IS_IOS ? 'ytc-ios' : 'ytc-mac'); };
  tagRoot();

  // ─── Mac: Safari's full-screen button kept full screen ─────────────────
  // With Tube Cleaner's native controls, Safari's full-screen button makes the <video> itself
  // full screen. YouTube notices and moves its player container into another part of the page
  // (~200 ms later), and moving an element out from under full screen makes Safari leave it:
  // the video went big and straight back. While a video is in Safari's full screen, page
  // scripts may not move anything that holds it; YouTube's move back afterwards is harmless.
  if (!IS_IOS) {
    let videoFullscreen = false;
    document.addEventListener('webkitpresentationmodechanged', (e) => {
      const v = e.target;
      if (v && v.tagName === 'VIDEO') videoFullscreen = v.webkitPresentationMode === 'fullscreen';
    }, true);
    const holdsFullscreenVideo = (node) => {
      if (!videoFullscreen || !node || node.nodeType !== 1 || !node.parentNode) return false;
      for (const v of node.getElementsByTagName('video')) if (v.webkitPresentationMode === 'fullscreen') return true;
      return false;
    };
    for (const name of ['appendChild', 'insertBefore']) {
      const orig = Node.prototype[name];
      Node.prototype[name] = function (node, ...rest) {
        if (holdsFullscreenVideo(node)) return node;
        return orig.call(this, node, ...rest);
      };
    }
  }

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
  if (CONFIG.shortsRedirect) {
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

  // A menu we moved out to <body> is left behind when Tube Cleaner rebuilds its toolbar (a new
  // video): it stayed open on its own, held our buttons on screen and caught the pointer.
  function dropOrphanMenus() {
    let dropped = false;
    for (const m of document.querySelectorAll('body > .wblock-tc-sponsor-menu, body > .wblock-tc-quality-menu')) {
      if (m.__ytcHome && !m.__ytcHome.isConnected) { m.remove(); dropped = true; }
    }
    if (dropped && !openMenus().length) { hideScrim(); updateUi(); }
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
    setupNativeMenus();
    dropOrphanMenus();
    if (!IS_IOS) { syncMacToolbar(); applyAutoCap(false); }
  }, 250);

  // ─── Styles ────────────────────────────────────────────────────────────
  /*
  Tube Cleaner class names are listed in its own section further down.

  SponsorBlock extension class names used below (if an update renames one, Find & Replace it):
    Notices ........ .sponsorSkipNoticeParent  .sponsorSkipNoticeTableContainer  table.sponsorSkipNotice
                     .sponsorSkipNoticeFadeIn  .sponsorSkipNoticeFadeOut  .sponsorSkipObject
                     .sponsorSkipMessage  .sponsorSkipLogo  .sponsorBlockSpacer  .sponsorSkipNoticeUnskipSection
                     .sponsorTimesInfoMessage  .sponsorSkipInfo  #sponsorTimesThanksForVoting(Info)Text
    Buttons ........ .sponsorSkipNoticeButton  .sponsorSkipNoticeCloseButton  .voteButton  .sponsorSkipNoticeTimeLeft
                     .submitButton  .sponsorSkipButton  .sponsorSkipDontShowButton
    Editor ......... .sponsorTimeEditInput  .sponsorTimeEditSelector  .sponsorTimeEditButton  .sponsorNowButton
    Menus .......... .sbSelector  .sbSelectorBackground  .sbSelectorOption
    Player/page .... .skipButtonControlBarContainer.mobile  #sbSkipIconControlBarImage
                     .sponsorBlockCategoryPill  .sponsorBlockTooltip  #previewbar .previewbar
  */
  const STYLE_ID = 'ytc-style';
  const CSS = "@property --ytc-rx { syntax: '<length>'; inherits: false; initial-value: 31px; }\n@property --ytc-ry { syntax: '<length>'; inherits: false; initial-value: 31px; }\n@property --ytc-blur { syntax: '<length>'; inherits: false; initial-value: 14.5px; }\n@property --ytc-fk { syntax: '<number>'; inherits: false; initial-value: 1; }\n  ytm-promoted-sparkles-web-renderer, ytm-promoted-video-renderer, ytm-companion-ad-renderer,\n  ytm-companion-slot, ad-slot-renderer, ytm-ad-slot-renderer, ytm-promoted-sparkles-text-search-renderer,\n  ytm-rich-item-renderer:has(ad-slot-renderer), ytm-paid-content-overlay-renderer, ytm-mealbar-promo-renderer,\n  .ytp-ad-overlay-container, .ytp-ad-image-overlay, .ytp-featured-product,\n  ytd-ad-slot-renderer, ytd-in-feed-ad-layout-renderer, ytd-promoted-sparkles-web-renderer,\n  ytd-promoted-video-renderer, ytd-display-ad-renderer, ytd-companion-slot-renderer,\n  ytd-action-companion-ad-renderer, ytd-player-legacy-desktop-watch-ads-renderer,\n  ytd-rich-item-renderer:has(ytd-ad-slot-renderer), ytd-banner-promo-renderer, ytd-statement-banner-renderer,\n  ytd-merch-shelf-renderer, ytd-engagement-panel-section-list-renderer[target-id=\"engagement-panel-ads\"],\n  #player-ads, #masthead-ad { display: none !important; }\n\n\n  .ytc-native-on .html5-video-player .html5-video-container { z-index: 40 !important; }\n  .ytc-native-on .html5-video-player .caption-window,\n  .ytc-native-on .html5-video-player .ytp-caption-window-container { z-index: 45 !important; pointer-events: none !important; }\n  .ytc-native-on #player-control-container, .ytc-native-on ytm-custom-control, .ytc-native-on #player-control-overlay,\n  .ytc-native-on .player-controls-background, .ytc-native-on .ytp-unmute,\n  .ytc-native-on .ytp-chrome-bottom, .ytc-native-on .ytp-chrome-top, .ytc-native-on .ytp-gradient-bottom,\n  .ytc-native-on .ytp-gradient-top, .ytc-native-on .ytp-large-play-button, .ytc-native-on .ytp-pause-overlay,\n  .ytc-native-on .ytp-ce-element, .ytc-native-on .ytp-cards-teaser { display: none !important; }\n  /* Anything else YouTube layers over the video stops catching taps (SponsorBlock's notices excepted). */\n  .ytc-native-on #player-container-id > :not(:has(video)):not(:is(.sponsorSkipNoticeParent)) { pointer-events: none !important; }\n\n\n  /* ── Design tokens ──\n     Menu values follow Pablo Cingolani's iOS menu rebuild (cingopablo.com/experiments/ios-menu).\n     Springs are sampled from a damped spring (bounce 0.15 and 0) as CSS linear() curves. */\n  :root {\n    --sbg-font: -apple-system, system-ui, \"SF Pro Text\", \"Helvetica Neue\", sans-serif;\n    --sbg-spring: linear(0, 0.1098, 0.3223, 0.5351, 0.7074, 0.831, 0.9119, 0.9606, 0.9873, 1.0002, 1.0053, 1.0063, 1.0055, 1.0041, 1.0028, 1.0017, 1.001, 1.0005, 1.0002, 1);\n    --sbg-smooth: linear(0, 0.2361, 0.5509, 0.7638, 0.8832, 0.9445, 0.9743, 0.9884, 0.9948, 0.9977, 0.999, 1);\n    --sbg-spring-time: 0.5s;\n    --sbg-blur: blur(14.5px) saturate(160%);\n    --sbg-menu-blur: blur(14.5px) saturate(160%);\n\n    /* Glass over video (always dark, like the system player's own controls) */\n    --sbg-radius: 24px;\n    --sbg-fill: oklch(0.3 0 0 / 0.32);\n    --sbg-rim: oklch(1 0 0 / 0.12);\n    --sbg-specular: inset 0 1px 0 oklch(1 0 0 / 0.22), inset 0 -1px 0 oklch(1 0 0 / 0.05);\n    --sbg-shadow: 0 10px 32px oklch(0 0 0 / 0.45);\n    --sbg-text: oklch(0.98 0 0);\n    --sbg-text-2: oklch(0.98 0 0 / 0.62);\n    --sbg-control: oklch(1 0 0 / 0.14);\n    --sbg-control-press: oklch(1 0 0 / 0.26);\n    --sbg-sep: oklch(1 0 0 / 0.1);\n    --sbg-tint: #0a84ff;\n    --sbg-accent: #ff453a;\n\n    /* Menus and popovers (follow light/dark) */\n    --sbg-menu-radius: 20px;\n    --sbg-menu-fill: rgba(246, 246, 248, 0.58);\n    --sbg-menu-rim: oklch(1 0 0 / 0.4);\n    --sbg-menu-shadow: 0 18px 50px rgba(0, 0, 0, 0.16), 0 2px 8px rgba(0, 0, 0, 0.06);\n    --sbg-menu-edge: inset 0 0 0 0.5px rgba(0, 0, 0, 0.05), inset 0 1px 1px rgba(255, 255, 255, 0.75);\n    --sbg-menu-text: #000;\n    --sbg-menu-text-2: rgba(60, 60, 67, 0.6);\n    --sbg-menu-press: rgba(0, 0, 0, 0.07);\n    --sbg-menu-sep: rgba(60, 60, 67, 0.2);\n  }\n  @media (prefers-color-scheme: dark) {\n    :root {\n      --sbg-menu-blur: blur(14.5px) saturate(160%);\n      --sbg-menu-fill: rgba(61, 60, 59, 0.61);\n      --sbg-menu-rim: oklch(1 0 0 / 0.1);\n      --sbg-menu-shadow: 0 18px 50px rgba(0, 0, 0, 0.38), 0 2px 8px rgba(0, 0, 0, 0.18);\n      --sbg-menu-edge: inset 0 0 0 0.5px rgba(255, 255, 255, 0.13), inset 0 1px 0.5px rgba(255, 255, 255, 0.14), inset 0 4px 5px -3px rgba(255, 255, 255, 0.07), inset 0 -0.5px 0.5px rgba(255, 255, 255, 0.05);\n      --sbg-menu-text: #fff;\n      --sbg-menu-text-2: rgba(235, 235, 245, 0.6);\n      --sbg-menu-press: rgba(255, 255, 255, 0.1);\n      --sbg-menu-sep: rgba(235, 235, 245, 0.14);\n    }\n  }\n  html[dark] {\n    --sbg-menu-blur: blur(14.5px) saturate(160%);\n    --sbg-menu-fill: rgba(61, 60, 59, 0.61);\n    --sbg-menu-rim: oklch(1 0 0 / 0.1);\n    --sbg-menu-shadow: 0 18px 50px rgba(0, 0, 0, 0.38), 0 2px 8px rgba(0, 0, 0, 0.18);\n    --sbg-menu-edge: inset 0 0 0 0.5px rgba(255, 255, 255, 0.13), inset 0 1px 0.5px rgba(255, 255, 255, 0.14), inset 0 4px 5px -3px rgba(255, 255, 255, 0.07), inset 0 -0.5px 0.5px rgba(255, 255, 255, 0.05);\n    --sbg-menu-text: #fff;\n    --sbg-menu-text-2: rgba(235, 235, 245, 0.6);\n    --sbg-menu-press: rgba(255, 255, 255, 0.1);\n    --sbg-menu-sep: rgba(235, 235, 245, 0.14);\n  }\n\n  /* ── Motion ── */\n  @keyframes sbg-materialize {          /* notices: rise, grow and sharpen into place */\n    from { opacity: 0; transform: translateY(12px) scale(0.9); }\n  }\n  @keyframes sbg-menu-open {            /* menus: grow out of where they were opened */\n    from { opacity: 0; transform: scale(0.6); }\n  }\n  @keyframes sbg-item-in {              /* menu rows: settle in just after the card */\n    from { opacity: 0; transform: translateY(-6px); }\n  }\n  @keyframes sbg-pop {                  /* popovers and the player Skip button */\n    from { opacity: 0; transform: scale(0.85); }\n  }\n\n  /* ── Skip / upcoming / submission notices ── */\n  html :is(.sponsorSkipNoticeParent) {\n    padding: 0 !important;\n    border-spacing: 0 !important;\n  }\n  html :is(.sponsorSkipObject), html :is(.sponsorSkipNoticeParent) {\n    font-family: var(--sbg-font) !important;\n    -webkit-font-smoothing: antialiased;\n  }\n  html :is(.sponsorSkipNoticeTableContainer) {\n    background: var(--sbg-fill) !important;\n    -webkit-backdrop-filter: var(--sbg-blur);\n    backdrop-filter: var(--sbg-blur);\n    border-radius: var(--sbg-radius) !important;\n    box-shadow: inset 0 0 0 1px var(--sbg-rim), var(--sbg-specular), var(--sbg-shadow) !important;\n    color: var(--sbg-text) !important;\n    transform-origin: bottom right;\n    transition: opacity 0.3s ease, transform var(--sbg-spring-time) var(--sbg-spring);\n  }\n  html :is(.sponsorSkipNoticeFadeIn) {\n    animation: sbg-materialize var(--sbg-spring-time) var(--sbg-spring) backwards !important;\n  }\n  html :is(.sponsorSkipNoticeFadeOut) {\n    /* Keeps SponsorBlock's slow fade (so there's time to tap Unskip), with a gentle shrink */\n    transition: opacity 3s cubic-bezier(0.55, 0.055, 0.675, 0.19), transform 3s cubic-bezier(0.55, 0.055, 0.675, 0.19) !important;\n    transform: scale(0.96);\n  }\n  html :is(table.sponsorSkipNotice) {\n    border-spacing: 10px 9px !important;\n    padding: 0 4px !important;\n  }\n  html :is(.sponsorSkipMessage) {\n    font: 600 15px/1.25 var(--sbg-font) !important;\n    letter-spacing: -0.2px;\n    color: var(--sbg-text) !important;\n  }\n  html :is(.sponsorSkipLogo) {\n    height: 20px !important;\n    filter: drop-shadow(0 1px 2px oklch(0 0 0 / 0.3));\n  }\n  html :is(.sponsorTimesInfoMessage, .sponsorSkipInfo, #sponsorTimesThanksForVotingText, #sponsorTimesThanksForVotingInfoText) {\n    font: 400 13px/1.35 var(--sbg-font) !important;\n    color: var(--sbg-text-2) !important;\n  }\n  html :is(.sponsorBlockSpacer) {\n    background: var(--sbg-sep) !important;\n    border: 0 !important;\n  }\n  html :is(.sponsorSkipNoticeUnskipSection) {\n    border-left: 0 !important;\n  }\n\n  /* Glass pill buttons (Unskip, Report, Hide, etc.) */\n  html :is(.sponsorSkipNoticeButton):not(:is(.sponsorSkipNoticeCloseButton)) {\n    -webkit-appearance: none; appearance: none;\n    display: inline-flex !important; align-items: center; justify-content: center;\n    min-height: 32px; padding: 0 14px !important; margin: 0 6px 0 0 !important;\n    border: 0 !important; border-radius: 999px !important;\n    background: var(--sbg-control) !important;\n    box-shadow: inset 0 1px 0 oklch(1 0 0 / 0.14);\n    color: var(--sbg-text) !important;\n    font: 500 15px/1 var(--sbg-font) !important;\n    letter-spacing: -0.2px;\n    -webkit-tap-highlight-color: transparent;\n    transition: transform var(--sbg-spring-time) var(--sbg-spring), background-color 0.2s ease;\n  }\n  html :is(.sponsorSkipNoticeCloseButton) {\n    box-sizing: content-box !important;\n    width: 10px !important; height: 10px !important;\n    padding: 9px !important; margin-left: 6px !important;\n    border-radius: 50% !important;\n    background: var(--sbg-control) !important;\n    -webkit-tap-highlight-color: transparent;\n    transition: transform var(--sbg-spring-time) var(--sbg-spring), background-color 0.2s ease;\n  }\n  html :is(table.sponsorSkipNotice) :is(.voteButton) {\n    box-sizing: content-box !important;\n    width: 18px !important; height: 18px !important;\n    padding: 7px !important; margin-right: 6px !important;\n    border-radius: 50% !important;\n    background: var(--sbg-control) !important;\n    -webkit-tap-highlight-color: transparent;\n    transition: transform var(--sbg-spring-time) var(--sbg-spring), background-color 0.2s ease;\n  }\n  html :is(table.sponsorSkipNotice) :is(.voteButton) svg { display: block; width: 18px !important; height: 18px !important; }\n  html :is(.sponsorSkipNoticeButton):active, html :is(.sponsorSkipNoticeCloseButton):active, html :is(table.sponsorSkipNotice) :is(.voteButton):active {\n    transform: scale(0.92);\n    background: var(--sbg-control-press) !important;\n    transition-duration: 0.12s;\n  }\n  html :is(.sponsorSkipNoticeTimeLeft) {\n    border: 0 !important; border-radius: 999px !important;\n    background: var(--sbg-control) !important;\n    padding: 5px 11px !important;\n    color: var(--sbg-text-2) !important;\n    font: 500 13px/1 var(--sbg-font) !important;\n    font-variant-numeric: tabular-nums;\n  }\n\n  /* Prominent buttons (Submit and similar) */\n  html :is(.submitButton, .sponsorSkipButton, .sponsorSkipDontShowButton) {\n    border: 0 !important; border-radius: 999px !important;\n    background: var(--sbg-accent) !important;\n    box-shadow: inset 0 1px 0 oklch(1 0 0 / 0.3), 0 4px 14px oklch(0.6 0.22 25 / 0.35) !important;\n    color: #fff !important; text-shadow: none !important;\n    font: 600 15px/1 var(--sbg-font) !important;\n    padding: 9px 18px !important;\n    transition: transform var(--sbg-spring-time) var(--sbg-spring), filter 0.2s ease;\n  }\n  html :is(.submitButton, .sponsorSkipButton, .sponsorSkipDontShowButton):active { transform: scale(0.94); filter: brightness(0.9); top: 0 !important; }\n\n  /* Submission editor fields */\n  html :is(.sponsorTimeEditInput) {\n    border: 0 !important; border-radius: 10px !important;\n    background: var(--sbg-control) !important;\n    color: var(--sbg-text) !important;\n    padding: 7px 10px !important;\n    font: 400 15px/1.2 var(--sbg-font) !important;\n    font-variant-numeric: tabular-nums;\n    outline: none;\n  }\n  html :is(.sponsorTimeEditInput):focus { box-shadow: 0 0 0 2px var(--sbg-tint) !important; }\n  html :is(.sponsorTimeEditSelector) {\n    -webkit-appearance: none; appearance: none;\n    border: 0 !important; border-radius: 999px !important;\n    background: var(--sbg-control) url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Cpath d='M7 10l5 5 5-5' fill='none' stroke='white' stroke-opacity='.7' stroke-width='2.5' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E\") no-repeat right 10px center / 14px !important;\n    color: var(--sbg-text) !important;\n    padding: 7px 32px 7px 14px !important;\n    font: 500 15px/1.2 var(--sbg-font) !important;\n  }\n  html :is(.sponsorTimeEditButton, .sponsorNowButton) {\n    text-decoration: none !important;\n    color: var(--sbg-tint) !important;\n    font-family: var(--sbg-font) !important; font-weight: 500 !important;\n  }\n\n  /* ── Menus (category chooser etc.): iOS 26 menu ── */\n  html :is(.sbSelector) {\n    z-index: 2000 !important;\n  }\n  html :is(.sbSelectorBackground) {\n    box-sizing: border-box;\n    width: 250px !important; max-width: calc(100vw - 24px);\n    padding: 12px !important;\n    border-radius: var(--sbg-menu-radius) !important;\n    background: var(--sbg-menu-fill) !important;\n    -webkit-backdrop-filter: var(--sbg-blur);\n    backdrop-filter: var(--sbg-blur);\n    box-shadow: inset 0 0 0 1px var(--sbg-menu-rim), var(--sbg-menu-shadow) !important;\n    text-align: left !important;\n    transform-origin: top center;\n    animation: sbg-menu-open 0.45s var(--sbg-spring) backwards;\n  }\n  html :is(.sbSelectorOption) {\n    display: flex !important; align-items: center; gap: 12px;\n    height: 44px; padding: 0 16px !important; margin: 0 !important;\n    border-radius: 999px !important;\n    background: transparent !important;\n    color: var(--sbg-menu-text) !important;\n    font: 400 15px/1 var(--sbg-font) !important;\n    text-align: left !important;\n    -webkit-tap-highlight-color: transparent;\n    animation: sbg-item-in 0.35s var(--sbg-smooth) 0.06s backwards;\n    transition: background-color 0.15s ease;\n  }\n  html :is(.sbSelectorOption) + :is(.sbSelectorOption) { margin-top: 0 !important; }\n  html :is(.sbSelectorOption):active { background: var(--sbg-menu-press) !important; }\n  @media (hover: none) {\n    html :is(.sbSelectorOption):hover:not(:active) { background: transparent !important; }\n  }\n\n  /* ── In-player Skip button (shows with YouTube's controls) ── */\n  html :is(.skipButtonControlBarContainer.mobile) {\n    height: 34px !important; padding: 0 14px 0 10px !important;\n    border-radius: 999px !important;\n    opacity: 1 !important;\n    background: var(--sbg-fill) !important;\n    -webkit-backdrop-filter: var(--sbg-blur);\n    backdrop-filter: var(--sbg-blur);\n    box-shadow: inset 0 0 0 1px var(--sbg-rim), var(--sbg-specular), 0 4px 16px oklch(0 0 0 / 0.3) !important;\n    color: var(--sbg-text) !important;\n    font: 600 14px/1 var(--sbg-font) !important;\n    -webkit-tap-highlight-color: transparent;\n    animation: sbg-pop 0.45s var(--sbg-spring) backwards;\n    transition: transform var(--sbg-spring-time) var(--sbg-spring);\n  }\n  html :is(.skipButtonControlBarContainer.mobile).textDisabled { width: 34px; padding: 0 !important; justify-content: center; }\n  html :is(.skipButtonControlBarContainer.mobile):active { transform: scale(0.92); transition-duration: 0.12s; }\n  html :is(.skipButtonControlBarContainer.mobile) :is(#sbSkipIconControlBarImage) { width: 18px !important; height: 18px !important; }\n\n  /* ── Category pill under the title ── */\n  html :is(.sponsorBlockCategoryPill) {\n    border-radius: 999px !important;\n    padding: 3px 11px !important;\n    font-family: var(--sbg-font) !important; font-weight: 600 !important;\n    background-image: linear-gradient(180deg, oklch(1 0 0 / 0.24), oklch(1 0 0 / 0) 65%) !important;\n    box-shadow: inset 0 1px 0 oklch(1 0 0 / 0.35), inset 0 0 0 1px oklch(1 0 0 / 0.16), 0 2px 10px oklch(0 0 0 / 0.12) !important;\n    -webkit-tap-highlight-color: transparent;\n    transition: transform var(--sbg-spring-time) var(--sbg-spring);\n  }\n  html :is(.sponsorBlockCategoryPill):active { transform: scale(0.95); transition-duration: 0.12s; }\n\n  /* ── Tooltips / popovers ── */\n  html :is(.sponsorBlockTooltip) {\n    border-radius: 18px !important;\n    padding: 12px 14px !important;\n    background: var(--sbg-menu-fill) !important;\n    -webkit-backdrop-filter: var(--sbg-blur);\n    backdrop-filter: var(--sbg-blur);\n    box-shadow: inset 0 0 0 1px var(--sbg-menu-rim), var(--sbg-menu-shadow) !important;\n    color: var(--sbg-menu-text) !important;\n    font: 400 13px/1.4 var(--sbg-font) !important;\n    animation: sbg-pop 0.45s var(--sbg-spring) backwards;\n  }\n  html :is(.sponsorBlockTooltip) a { color: var(--sbg-tint) !important; }\n  html :is(.sponsorBlockTooltip)::after { display: none !important; }\n\n  /* ── Segment bar ── */\n  html :is(#previewbar .previewbar) { border-radius: 999px; }\n\n  @media (prefers-reduced-motion: reduce) {\n    html :is(.sponsorSkipNoticeFadeIn), html :is(.sbSelectorBackground), html :is(.sbSelectorOption),\n    html :is(.skipButtonControlBarContainer.mobile), html :is(.sponsorBlockTooltip) { animation-name: none !important; }\n  }\n\n\n/* ════════════════════════════════════════════════════════════════════════\n   wBlock Tube Cleaner: SB / quality / LIVE buttons, quality menu, SponsorBlock panel, skip notice\n   Class names (if Tube Cleaner renames one, Find & Replace it):\n     .wblock-tc-toolbar  .wblock-tc-toolbar-hidden  .wblock-tc-quality-button  .wblock-tc-sponsor-button\n     .wblock-tc-live-button  .wblock-tc-quality-menu  .wblock-tc-sponsor-menu  .wblock-tc-sponsor-close\n     .wblock-tc-sponsor-notice\n   Tube Cleaner styles these inline, so everything here needs !important.\n   ════════════════════════════════════════════════════════════════════════ */\n:root {\n  /* Where the button row sits: centred on the video, level with Safari's top row of controls */\n  --ytc-bar-top: -1px;\n  --ytc-bar-height: 32px;\n  --tc-menu-control: rgba(120, 120, 128, 0.16);\n  --tc-switch-off: rgba(120, 120, 128, 0.16);\n  --tc-switch-on: #34c759;\n  --tc-tint: #007aff;\n  --tc-destructive: #ff3b30;\n  --tc-solid: rgb(242, 242, 247);\n}\n@media (prefers-color-scheme: dark) {\n  :root {\n    --tc-menu-control: rgba(120, 120, 128, 0.32);\n    --tc-switch-off: rgba(120, 120, 128, 0.32);\n    --tc-switch-on: #30d158;\n    --tc-tint: #0a84ff;\n    --tc-destructive: #ff453a;\n    --tc-solid: rgb(44, 44, 46);\n  }\n}\n\n/* ── Buttons on the video: plain glyphs like Safari's own controls ── */\n:root:root .wblock-tc-toolbar {\n  top: var(--ytc-bar-top) !important; bottom: auto !important;\n  left: 0 !important; right: 0 !important;\n  flex-direction: row !important; align-items: center !important; justify-content: center !important; gap: 0 !important;\n  /* Visibility follows Safari's controls (the script sets .ytc-ui-on): fade out 0.25 s, in 0.1 s */\n  opacity: 0 !important;\n  transition: opacity 0.25s linear !important;\n}\n:root:root.ytc-ui-on .wblock-tc-toolbar { opacity: 1 !important; transition-duration: 0.1s !important; }\n/* Going full screen / PiP: gone at once, no fade */\n:root:root.ytc-fullscreen .wblock-tc-toolbar { opacity: 0 !important; visibility: hidden !important; transition: none !important; }\n/* Back from full screen: appear at once, as Safari's controls do */\n:root:root.ytc-instant .wblock-tc-toolbar { transition: none !important; }\n.ytc-quality-select:not(.ytc-floating-select) { display: none !important; }\n:root:root :is(.wblock-tc-quality-button, .wblock-tc-sponsor-button) { touch-action: manipulation; }\n:root:root:not(.ytc-ui-on) .wblock-tc-toolbar,\n:root:root:not(.ytc-ui-on) .wblock-tc-toolbar * { pointer-events: none !important; }\n:root:root.ytc-ui-on .wblock-tc-toolbar :is(button, select) { pointer-events: auto !important; }\n/* Invisible native <select> over the quality button: a tap opens Safari's own menu there */\n:root:root .wblock-tc-toolbar .ytc-native-select {\n  position: absolute; inset: 0; z-index: 1;\n  width: 100%; height: 100%; margin: 0; padding: 0; border: 0;\n  opacity: 0; font-size: 16px; cursor: pointer;\n  -webkit-appearance: none; appearance: none;\n  -webkit-tap-highlight-color: transparent;\n}\n:root:root .wblock-tc-toolbar div:has(> .ytc-native-select:active) > .wblock-tc-quality-button {\n  transform: scale(0.9);\n  background: oklch(1 0 0 / 0.2) !important;\n  transition-duration: 0.12s !important;\n}\n:root:root .wblock-tc-toolbar > div { gap: 0 !important; }\n:root:root :is(.wblock-tc-quality-button, .wblock-tc-sponsor-button, .wblock-tc-live-button, .wblock-tc-audio-button, .wblock-tc-theater-button) {\n  box-sizing: border-box !important;\n  height: var(--ytc-bar-height) !important; min-height: 0 !important; min-width: var(--ytc-bar-height) !important;\n  padding: 0 10px !important;\n  border: 0 !important; border-radius: 999px !important;\n  background: transparent !important;\n  box-shadow: none !important;\n  font: 600 14px/1 var(--sbg-font) !important; letter-spacing: -0.15px !important;\n  text-shadow: none !important;\n  -webkit-font-smoothing: antialiased;\n  -webkit-tap-highlight-color: transparent;\n  transition: transform var(--sbg-spring-time) var(--sbg-spring), background-color 0.25s ease !important;\n}\n/* Same glyph colour as Safari's own player controls (WebKit media-controls.css:\n   --primary-glyph-color rgba(255,255,255,0.75), drawn with plus-lighter) */\n:root:root .wblock-tc-toolbar { mix-blend-mode: plus-lighter; }\n:root:root .wblock-tc-quality-button { color: rgba(255, 255, 255, 0.75) !important; padding-left: 4px !important; }\n/* SponsorBlock button: a sliders glyph (player options) instead of a green \"SB\" */\n:root:root .wblock-tc-sponsor-button {\n  width: 28px !important; min-width: 28px !important;\n  padding: 0 !important;\n  color: rgba(255, 255, 255, 0.75) !important; font-size: 0 !important; text-shadow: none !important;\n  filter: none !important;\n}\n:root:root .wblock-tc-sponsor-button::before {\n  content: \"\"; display: block; width: 18px; height: 18px; margin: auto;\n  background: currentColor;\n  -webkit-mask: url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='1.6' stroke-linecap='round'%3E%3Cpath d='M3.5 6.5h9.7M17.8 6.5H20.5M3.5 12h2.7M10.8 12H20.5M3.5 17.5h9.2M17.3 17.5H20.5'/%3E%3Ccircle cx='15.5' cy='6.5' r='2.3'/%3E%3Ccircle cx='8.5' cy='12' r='2.3'/%3E%3Ccircle cx='15' cy='17.5' r='2.3'/%3E%3C/svg%3E\") center / contain no-repeat;\n          mask: url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='1.6' stroke-linecap='round'%3E%3Cpath d='M3.5 6.5h9.7M17.8 6.5H20.5M3.5 12h2.7M10.8 12H20.5M3.5 17.5h9.2M17.3 17.5H20.5'/%3E%3Ccircle cx='15.5' cy='6.5' r='2.3'/%3E%3Ccircle cx='8.5' cy='12' r='2.3'/%3E%3Ccircle cx='15' cy='17.5' r='2.3'/%3E%3C/svg%3E\") center / contain no-repeat;\n}\n:root:root .wblock-tc-sponsor-button[aria-pressed=\"false\"] { opacity: 0.55; }\n:root:root .wblock-tc-live-button { font-size: 13px !important; letter-spacing: 0.2px !important; }\n/* Pressed: a soft highlight the same capsule shape as the button */\n:root:root :is(.wblock-tc-quality-button, .wblock-tc-sponsor-button, .wblock-tc-live-button, .wblock-tc-audio-button, .wblock-tc-theater-button):active {\n  transform: scale(0.9);\n  background: oklch(1 0 0 / 0.2) !important;\n  transition-duration: 0.12s !important;\n}\n:root:root.ytc-mac :is(.wblock-tc-quality-button, .wblock-tc-sponsor-button)[aria-expanded=\"true\"] { background: oklch(1 0 0 / 0.16) !important; }\n\n/* ── Menus: the script pins them over their button and runs the iOS-style morph ── */\n:root:root :is(.wblock-tc-quality-menu, .wblock-tc-sponsor-menu) {\n  position: fixed !important;\n  margin: 0 !important;\n  z-index: 2147483647 !important;\n  overscroll-behavior: contain;\n  -webkit-tap-highlight-color: transparent;\n}\n:root:root :is(.wblock-tc-quality-menu, .wblock-tc-sponsor-menu, .ytc-popmenu) * { -webkit-tap-highlight-color: transparent; }\n/* Invisible layer behind an open menu: a touch anywhere outside closes it and presses nothing else */\n.ytc-scrim {\n  position: fixed; inset: 0; z-index: 2147483646;\n  background: transparent; touch-action: none;\n  -webkit-tap-highlight-color: transparent;\n}\n/* Copy left behind when Tube Cleaner closes a menu, so it can shrink back into its button */\n:root:root .ytc-ghost { pointer-events: none !important; }\n:root:root .ytc-closing { display: block !important; pointer-events: none !important; }\n:root:root .wblock-tc-sponsor-menu.ytc-closing { display: flex !important; flex-direction: column !important; }\n\n/* ── Quality menu: iOS 26 menu ── */\n:root:root .wblock-tc-quality-menu {\n  box-sizing: border-box !important;\n  min-width: 210px !important;\n  padding: 8px !important;\n  overflow-y: auto !important;\n  border: 0 !important;\n  border-radius: var(--sbg-menu-radius) !important;\n  background: var(--sbg-menu-fill) !important;\n  -webkit-backdrop-filter: var(--sbg-menu-blur) !important; backdrop-filter: var(--sbg-menu-blur) !important;\n  box-shadow: var(--sbg-menu-edge), var(--sbg-menu-shadow) !important;\n  color-scheme: light dark !important;\n  font: 400 17px/1.3 var(--sbg-font) !important; font: -apple-system-body !important;\n  scrollbar-width: none;\n}\n:root:root .wblock-tc-quality-menu::-webkit-scrollbar { display: none; }\n:root:root .wblock-tc-quality-menu button {\n  display: flex !important; align-items: center !important; gap: 10px !important;\n  box-sizing: border-box !important;\n  width: 100% !important; height: 44px !important;\n  padding: 0 18px 0 12px !important;\n  border-radius: 999px !important;\n  background: transparent !important;\n  color: var(--sbg-menu-text) !important;\n  font: 400 17px/1.3 var(--sbg-font) !important; font: -apple-system-body !important;\n  -webkit-tap-highlight-color: transparent;\n  transition: background-color 0.15s ease !important;\n}\n/* Leading checkmark on the selected row (Tube Cleaner marks it by colouring the text #4fc3f7) */\n:root:root .wblock-tc-quality-menu button::before {\n  content: \"\"; flex: 0 0 17px; height: 17px;\n  background: currentColor;\n  -webkit-mask: url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Cpath d='M5 12.5l4.5 4.5L19 7.5' fill='none' stroke='black' stroke-width='2.8' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E\") center / contain no-repeat;\n          mask: url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Cpath d='M5 12.5l4.5 4.5L19 7.5' fill='none' stroke='black' stroke-width='2.8' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E\") center / contain no-repeat;\n  visibility: hidden;\n}\n:root:root .wblock-tc-quality-menu button:is([style*=\"79, 195, 247\"], [style*=\"4fc3f7\"])::before { visibility: visible; }\n:root:root .wblock-tc-quality-menu button:is([style*=\"79, 195, 247\"], [style*=\"4fc3f7\"]) { font-weight: 400 !important; }\n:root:root .wblock-tc-quality-menu button:hover { background: transparent !important; }\n:root:root .wblock-tc-quality-menu button:active { background: var(--sbg-menu-press) !important; }\n@media (hover: hover) and (pointer: fine) {\n  :root:root .wblock-tc-quality-menu button:hover { background: var(--sbg-menu-press) !important; }\n}\n\n/* ── SponsorBlock settings panel: iOS glass popover ── */\n:root:root .wblock-tc-sponsor-menu {\n  box-sizing: border-box !important;\n  width: min(340px, calc(100vw - 24px)) !important;\n  padding: 0 !important;\n  border: 0 !important;\n  /* Shape and material run through registered properties so the opening animation can\n     drive them (an animation can't override !important values directly). */\n  border-radius: var(--ytc-rx, 31px) / var(--ytc-ry, 31px) !important;\n  background: color-mix(in srgb, var(--sbg-menu-fill) calc(var(--ytc-fk, 1) * 100%), transparent) !important;\n  -webkit-backdrop-filter: blur(var(--ytc-blur, 14.5px)) saturate(160%) !important; backdrop-filter: blur(var(--ytc-blur, 14.5px)) saturate(160%) !important;\n  box-shadow: var(--sbg-menu-edge), var(--sbg-menu-shadow) !important;\n  color: var(--sbg-menu-text) !important;\n  color-scheme: light dark;\n  font: 400 17px/1.3 var(--sbg-font) !important; font: -apple-system-body !important;\n  overflow: hidden !important;\n}\n\n/* iOS: the shadow of Safari's menu (measured against the page under it: ~11 % darker at the\n   bottom edge, gone ~30 pt below, ~5 % at the sides) */\n:root:root.ytc-ios { --ytc-panel-shadow: 0 12px 28px rgba(0, 0, 0, 0.14); }\n:root:root.ytc-ios .wblock-tc-sponsor-menu { box-shadow: var(--sbg-menu-edge), var(--ytc-panel-shadow) !important; }\n/* While it opens the panel is clipped to its growing shape, which would cut its shadow off, so a\n   layer under it draws the shadow in the same shape (the script swaps them back at the end) */\n:root:root .wblock-tc-sponsor-menu.ytc-opening { box-shadow: var(--sbg-menu-edge) !important; }\n.ytc-open-shadow {\n  position: fixed; z-index: 2147483647; pointer-events: none;\n  box-sizing: border-box; transform-origin: 0 0; border-radius: 31px;\n  box-shadow: var(--ytc-panel-shadow);\n}\n/* The title row stays put; the rows below it scroll */\n:root:root .wblock-tc-sponsor-menu[style*=\"display: block\"] { display: flex !important; flex-direction: column !important; }\n:root:root .wblock-tc-sponsor-menu .ytc-scroll {\n  flex: 1 1 auto; min-height: 0;\n  overflow-y: auto; overscroll-behavior: contain; -webkit-overflow-scrolling: touch;\n  padding: 0 16px;\n  scrollbar-width: none;\n}\n:root:root .wblock-tc-sponsor-menu .ytc-scroll::-webkit-scrollbar { display: none; }\n:root:root .wblock-tc-sponsor-menu::-webkit-scrollbar { display: none; }\n/* Title row: centred title, close button on the right, hairline below (like an iOS sheet) */\n:root:root .wblock-tc-sponsor-menu > .ytc-header {\n  position: relative !important; top: auto !important;\n  flex: none;\n  justify-content: center !important;\n  min-height: 48px; box-sizing: border-box;\n  margin: 0 !important;\n  padding: 0 16px !important;\n  background: transparent !important;\n  border-bottom: 0.5px solid var(--sbg-menu-sep);\n  font: 600 17px/1.25 var(--sbg-font) !important; font: -apple-system-headline !important;\n}\n:root:root .wblock-tc-sponsor-close { display: none !important; }\n:root:root .wblock-tc-sponsor-close.ytc-unused {\n  position: absolute !important; right: 12px; top: 50%; translate: 0 -50%;\n  display: flex !important; align-items: center !important; justify-content: center !important;\n  width: 30px !important; height: 30px !important;\n  padding: 0 !important;\n  border-radius: 50% !important;\n  background: var(--tc-menu-control) !important;\n  color: var(--sbg-menu-text-2) !important;\n  font-size: 0 !important; line-height: 0 !important;\n  -webkit-tap-highlight-color: transparent;\n  transition: transform var(--sbg-spring-time) var(--sbg-spring) !important;\n}\n/* Drawn X, so it sits exactly in the centre (the text \"×\" doesn't) */\n:root:root .wblock-tc-sponsor-close::before {\n  content: \"\"; width: 11px; height: 11px;\n  background: currentColor;\n  -webkit-mask: url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 12 12'%3E%3Cpath d='M1.5 1.5l9 9M10.5 1.5l-9 9' stroke='black' stroke-width='2.2' stroke-linecap='round'/%3E%3C/svg%3E\") center / contain no-repeat;\n          mask: url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 12 12'%3E%3Cpath d='M1.5 1.5l9 9M10.5 1.5l-9 9' stroke='black' stroke-width='2.2' stroke-linecap='round'/%3E%3C/svg%3E\") center / contain no-repeat;\n}\n:root:root .wblock-tc-sponsor-close:active { transform: scale(0.88); }\n/* Rows */\n:root:root .wblock-tc-sponsor-menu label:has(> input[type=\"checkbox\"]) { min-height: 50px; }\n:root:root .wblock-tc-sponsor-menu label { min-height: 44px; padding: 0 !important; font: 400 17px/1.3 var(--sbg-font) !important; font: -apple-system-body !important; }\n:root:root .wblock-tc-sponsor-menu .ytc-hidden-row { display: none !important; }\n:root:root .wblock-tc-sponsor-menu label > span[style*=\"width: 9px\"] { display: none !important; }\n/* No colour dots (the row is a dot | label | value grid, so it loses the dot's column too) */\n:root:root .wblock-tc-sponsor-menu label:has(> span[style*=\"width: 9px\"]) { grid-template-columns: 1fr auto !important; }\n/* No title: the first row is the \"SponsorBlock\" switch, as Settings names a feature's switch */\n:root:root .wblock-tc-sponsor-menu > .ytc-header { display: none !important; }\n:root:root .wblock-tc-sponsor-menu .ytc-scroll { padding-top: 4px !important; }\n/* The per-video switches are their own group */\n:root:root .wblock-tc-sponsor-menu .ytc-group-start { border-top: 0.5px solid var(--sbg-menu-sep); }\n:root:root .wblock-tc-sponsor-menu div[style*=\"height: 1px\"] { background: var(--sbg-menu-sep) !important; margin: 0 !important; height: 0.5px !important; }\n/* Footer: only \"Reset to Defaults\", centred at the end of the list, in red because it discards your settings */\n:root:root .wblock-tc-sponsor-menu .ytc-footer {\n  justify-content: center !important;\n  margin: 6px -16px 0 !important; padding: 4px 16px 6px !important;\n  border-top: 0.5px solid var(--sbg-menu-sep) !important;\n}\n:root:root .wblock-tc-sponsor-menu .ytc-footer > span { display: none !important; }\n:root:root .wblock-tc-sponsor-menu .ytc-footer > button {\n  min-height: 44px; padding: 0 16px !important; border-radius: 999px !important;\n  color: var(--tc-destructive) !important;\n  font: 400 17px/1.3 var(--sbg-font) !important; font: -apple-system-body !important;\n  -webkit-tap-highlight-color: transparent;\n  transition: background-color 0.2s ease !important;\n}\n:root:root .wblock-tc-sponsor-menu .ytc-footer > button:active { background: var(--tc-menu-control) !important; transition-duration: 0.1s !important; }\n\n/* Checkboxes become iOS 26 switches: oval track, capsule thumb that swells into a glass lens\n   while pressed, then springs across. The box is larger than the 63x28 track so the lens has room.\n   The script also marks them as Safari \"switch\" inputs, which plays the system haptic. */\n:root:root .wblock-tc-sponsor-menu input[type=\"checkbox\"] {\n  -webkit-appearance: none !important; appearance: none !important;\n  order: 2; margin: 0 -4px 0 auto !important; flex: 0 0 auto;\n  box-sizing: border-box !important;\n  width: 71px !important; height: 36px !important;\n  padding: 4px !important;\n  border: 0 !important; border-radius: 999px !important;\n  color: transparent !important;\n  background-color: var(--tc-switch-off) !important;\n  background-image: url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='-2 -1 41 28'%3E%3Cdefs%3E%3Cfilter id='s' x='-20%25' y='-30%25' width='140%25' height='170%25'%3E%3CfeDropShadow dx='0' dy='1' stdDeviation='1' flood-opacity='.18'/%3E%3C/filter%3E%3C/defs%3E%3Crect x='0' y='0' width='37' height='24' rx='12' fill='white' filter='url(%23s)'/%3E%3C/svg%3E\"), linear-gradient(transparent, transparent) !important;\n  background-repeat: no-repeat !important;\n  background-origin: border-box, content-box !important;\n  background-clip: border-box, content-box !important;\n  background-size: 41px 28px, auto !important;\n  background-position: 4px 5px, 0 0 !important;\n  box-shadow: none !important; filter: none !important;\n  transition:\n    background-color 0.3s ease,\n    background-position 0.5s var(--sbg-spring),\n    background-size 0.5s var(--sbg-spring) !important;\n  -webkit-tap-highlight-color: transparent;\n}\n:root:root .wblock-tc-sponsor-menu input[type=\"checkbox\"]:checked {\n  background-color: var(--tc-switch-on) !important;\n  background-position: 26px 5px, 0 0 !important;\n}\n/* Pressed: the thumb swells into a clear glass lens */\n:root:root .wblock-tc-sponsor-menu input[type=\"checkbox\"]:active {\n  background-image: url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 47 34'%3E%3Cdefs%3E%3ClinearGradient id='g' x1='0' y1='0' x2='0' y2='1'%3E%3Cstop offset='0' stop-color='white' stop-opacity='.55'/%3E%3Cstop offset='1' stop-color='white' stop-opacity='.2'/%3E%3C/linearGradient%3E%3C/defs%3E%3Crect x='0.75' y='0.75' width='45.5' height='32.5' rx='16.25' fill='url(%23g)' stroke='white' stroke-opacity='.85' stroke-width='1.5'/%3E%3C/svg%3E\"), linear-gradient(transparent, transparent) !important;\n  background-size: 47px 34px, auto !important;\n  background-position: 1px 1px, 0 0 !important;\n  transition-duration: 0.2s, 0.35s, 0.35s !important;\n}\n:root:root .wblock-tc-sponsor-menu input[type=\"checkbox\"]:checked:active { background-position: 23px 1px, 0 0 !important; }\n:root:root .wblock-tc-sponsor-menu label:has(> input[type=\"checkbox\"]) { justify-content: space-between !important; }\n\n/* Dropdowns are drawn like iOS pop-up buttons (value and chevrons, a capsule highlight only\n   while pressed) and open Safari's native menu from the real <select>. */\n:root:root .wblock-tc-sponsor-menu select {\n  -webkit-appearance: none !important; appearance: none !important;\n  max-width: 170px !important;\n  margin: 0 -8px 0 0 !important;\n  border: 0 !important; border-radius: 999px !important;\n  padding: 7px 28px 7px 10px !important;\n  background: transparent url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Cpath d='M8 9.5l4-4 4 4M8 14.5l4 4 4-4' fill='none' stroke='%238e8e93' stroke-width='2.4' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E\") no-repeat right 8px center / 14px !important;\n  color: var(--sbg-menu-text-2) !important;\n  font: 400 17px/1.3 var(--sbg-font) !important; font: -apple-system-body !important;\n  text-align: right; text-align-last: right; text-overflow: ellipsis;\n  outline: none !important; box-shadow: none !important;\n  -webkit-tap-highlight-color: transparent !important;\n  transition: background-color 0.2s ease !important;\n}\n:root:root .wblock-tc-sponsor-menu select:active { background-color: var(--tc-menu-control) !important; transition-duration: 0.1s !important; }\n/* The script wraps each select: a drawn value + chevrons, with the real select hidden */\n:root:root .wblock-tc-sponsor-menu .ytc-select {\n  position: relative; display: inline-flex; align-items: center; justify-self: end;\n  max-width: 180px; margin-right: -8px;\n  border-radius: 999px;\n  transition: background-color 0.2s ease;\n}\n:root:root .wblock-tc-sponsor-menu .ytc-select-face {\n  -webkit-appearance: none; appearance: none;\n  display: block; max-width: 100%; overflow: hidden; white-space: nowrap; text-overflow: ellipsis;\n  margin: 0; border: 0; border-radius: 999px;\n  padding: 7px 28px 7px 10px;\n  background: transparent url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Cpath d='M8 9.5l4-4 4 4M8 14.5l4 4 4-4' fill='none' stroke='%238e8e93' stroke-width='2.4' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E\") no-repeat right 8px center / 14px;\n  color: var(--sbg-menu-text-2);\n  font: 400 17px/1.3 var(--sbg-font); font: -apple-system-body;\n  text-align: right; cursor: pointer;\n  -webkit-tap-highlight-color: transparent;\n  transition: background-color 0.2s ease;\n}\n:root:root .wblock-tc-sponsor-menu .ytc-select-face:active { background-color: var(--tc-menu-control); transition-duration: 0.1s; }\n:root:root .wblock-tc-sponsor-menu .ytc-select-face:disabled { opacity: 0.4; }\n:root:root .wblock-tc-sponsor-menu .ytc-select > select { display: none !important; }\n/* The quality <select>, moved out as a 1 px point or strip while Safari's menu is open */\n.ytc-floating-select {\n  width: 1px !important; height: 1px !important; max-width: 1px !important;\n  margin: 0 !important; padding: 0 !important; border: 0 !important;\n  opacity: 0 !important; pointer-events: none !important;\n  z-index: 2147483647 !important; font-size: 16px !important;\n  -webkit-appearance: none !important; appearance: none !important;\n}\n/* Layer that swallows the tap which dismisses a native menu (sits above the panel too) */\n.ytc-scrim.ytc-scrim-top { z-index: 2147483647; }\n\n:root:root .wblock-tc-sponsor-menu select:disabled { opacity: 0.4; }\n\n\n/* ── Skip notice on the video: centred just under the button row ── */\n:root:root .wblock-tc-sponsor-notice {\n  top: calc(var(--ytc-bar-top) + var(--ytc-bar-height) + 6px) !important;\n  left: 50% !important; right: auto !important;\n  translate: -50% 0;\n  white-space: nowrap;\n  gap: 12px !important;\n  padding: 4px 4px 4px 14px !important;\n  border-radius: 999px !important;\n  background: var(--sbg-fill) !important;\n  -webkit-backdrop-filter: var(--sbg-blur) !important; backdrop-filter: var(--sbg-blur) !important;\n  box-shadow: inset 0 0 0 1px var(--sbg-rim), var(--sbg-specular), 0 6px 20px oklch(0 0 0 / 0.2) !important;\n  font: 600 14px/1.2 var(--sbg-font) !important; letter-spacing: -0.15px;\n  transform-origin: top center;\n  animation: sbg-materialize var(--sbg-spring-time) var(--sbg-spring) backwards;\n  transition: opacity 0.3s ease, transform 0.3s ease !important;\n}\n:root:root .wblock-tc-sponsor-notice[style*=\"opacity: 0\"] { transform: scale(0.94); }\n:root:root .wblock-tc-sponsor-notice button {\n  height: 30px; padding: 0 13px !important;\n  border-radius: 999px !important;\n  background: var(--sbg-control) !important;\n  color: #fff !important;\n  font: 600 14px/1 var(--sbg-font) !important;\n  -webkit-tap-highlight-color: transparent;\n  transition: transform var(--sbg-spring-time) var(--sbg-spring), background-color 0.2s ease !important;\n}\n:root:root .wblock-tc-sponsor-notice button:active { transform: scale(0.92); background: var(--sbg-control-press) !important; }\n\n@media (prefers-reduced-motion: reduce) {\n  :root:root :is(.wblock-tc-quality-menu, .wblock-tc-quality-menu button, .wblock-tc-sponsor-menu, .wblock-tc-sponsor-notice, .ytc-ghost) { animation: none !important; }\n}\n\n\n\n\n/* Status toast from YouTube-Clean.user.js (shown once per tab, confirms styles are loading) */\n.ytc-toast {\n  position: fixed; left: 50%; bottom: calc(env(safe-area-inset-bottom, 0px) + 28px); z-index: 2147483647;\n  padding: 10px 18px; border-radius: 22px; pointer-events: none; white-space: nowrap;\n  background: var(--sbg-fill, rgba(30,30,30,.6));\n  -webkit-backdrop-filter: var(--sbg-blur); backdrop-filter: var(--sbg-blur);\n  box-shadow: inset 0 0 0 1px var(--sbg-rim), var(--sbg-specular), var(--sbg-shadow);\n  color: #fff; font: 600 14px/1.2 var(--sbg-font);\n  transform: translateX(-50%); opacity: 0;\n  animation: ytc-toast 2.6s var(--sbg-smooth) both;\n}\n@keyframes ytc-toast {\n  0% { opacity: 0; transform: translate(-50%, 14px) scale(0.9); }\n  15%, 80% { opacity: 1; transform: translate(-50%, 0) scale(1); }\n  100% { opacity: 0; transform: translate(-50%, 0) scale(0.96); }\n}\n/* ══ Safari on the Mac ══ (only .ytc-mac; the iPhone/iPad look above is untouched)\n   Safari's own inline controls are glass capsules 46 px tall, 6 px in from the video's edges\n   (top-left: full screen + PiP, top-right: volume, bottom: transport). Measured from screenshots\n   (Safari 27.2): the glass shows about half of the blurred video plus a neutral dark grey. The\n   buttons here become one more capsule, centred at the top, with icon buttons like Safari's. */\n:root:root.ytc-mac { --ytc-bar-top: 6px; --ytc-bar-height: 46px; }\n:root:root.ytc-mac .wblock-tc-toolbar {\n  left: 50% !important; right: auto !important; transform: translateX(-50%) !important;\n  /* 4 px + the buttons' 2 px margin = 6 px from the capsule's edge, the same as above and below\n     (46 − 34) / 2, so a button's round highlight is concentric with the capsule's end */\n  height: var(--ytc-bar-height) !important; padding: 0 4px !important; box-sizing: border-box !important;\n  border-radius: 999px !important;\n  background: rgba(50, 50, 50, 0.5) !important;\n  -webkit-backdrop-filter: blur(20px) !important; backdrop-filter: blur(20px) !important;\n  mix-blend-mode: normal !important;\n}\n:root:root.ytc-mac .wblock-tc-toolbar > div { gap: 0 !important; }\n:root:root.ytc-mac :is(.wblock-tc-quality-button, .wblock-tc-sponsor-button, .wblock-tc-live-button, .wblock-tc-audio-button, .wblock-tc-theater-button) {\n  height: 34px !important; min-width: 34px !important; margin: 0 2px !important;\n  /* Safari's glyphs on the Mac are pure white (measured 255,255,255), not the iOS 75 % + plus-lighter */\n  color: #fff !important; mix-blend-mode: normal !important;\n  cursor: default !important;\n  transition: color 0.12s ease, background-color 0.12s ease !important;\n}\n:root:root.ytc-mac :is:root:root.ytc-mac :is(.wblock-tc-quality-button, .wblock-tc-sponsor-button, .wblock-tc-live-button, .wblock-tc-audio-button, .wblock-tc-theater-button):active {\n  transform: none; background: transparent !important; color: rgba(255, 255, 255, 0.5) !important;\n}\n:root:root.ytc-mac .wblock-tc-sponsor-button { width: 34px !important; }\n:root:root.ytc-mac .wblock-tc-sponsor-button::before { width: 19px; height: 19px; -webkit-mask: url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2' stroke-linecap='round'%3E%3Cpath d='M3.5 6.5h9.4M18.1 6.5H20.5M3.5 12h2.4M11.1 12H20.5M3.5 17.5h8.9M17.6 17.5H20.5'/%3E%3Ccircle cx='15.5' cy='6.5' r='2.4'/%3E%3Ccircle cx='8.5' cy='12' r='2.4'/%3E%3Ccircle cx='15' cy='17.5' r='2.4'/%3E%3C/svg%3E\") center / contain no-repeat; mask: url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2' stroke-linecap='round'%3E%3Cpath d='M3.5 6.5h9.4M18.1 6.5H20.5M3.5 12h2.4M11.1 12H20.5M3.5 17.5h8.9M17.6 17.5H20.5'/%3E%3Ccircle cx='15.5' cy='6.5' r='2.4'/%3E%3Ccircle cx='8.5' cy='12' r='2.4'/%3E%3Ccircle cx='15' cy='17.5' r='2.4'/%3E%3C/svg%3E\") center / contain no-repeat; }\n/* Quality: the current quality as a short label, in the style of Safari's time readout */\n:root:root.ytc-mac .wblock-tc-quality-button { font-size: 0 !important; padding: 0 8px !important; }\n:root:root.ytc-mac .wblock-tc-quality-button::after {\n  content: attr(data-ytc-label); font: 600 13px/1 var(--sbg-font); font-variant-numeric: tabular-nums; letter-spacing: 0;\n}\n/* Audio only / Theater: icons; \"on\" is the icon at full white in a soft filled circle,\n   the way a toggled control reads on macOS */\n:root:root.ytc-mac :is(.wblock-tc-audio-button, .wblock-tc-theater-button) {\n  width: 34px !important; padding: 0 !important; font-size: 0 !important; border-radius: 999px !important;\n}\n:root:root.ytc-mac :is(.wblock-tc-audio-button, .wblock-tc-theater-button)::before {\n  content: \"\"; display: block; width: 19px; height: 19px; margin: auto; background: currentColor;\n}\n:root:root.ytc-mac .wblock-tc-audio-button::before { -webkit-mask: url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M4 10v4M8 7v10M12 4v16M16 8v8M20 10.5v3'/%3E%3C/svg%3E\") center / contain no-repeat; mask: url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M4 10v4M8 7v10M12 4v16M16 8v8M20 10.5v3'/%3E%3C/svg%3E\") center / contain no-repeat; }\n:root:root.ytc-mac .wblock-tc-theater-button::before { -webkit-mask: url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Crect x='2.5' y='6' width='19' height='12' rx='2.5'/%3E%3Cpath d='M6.5 12h11M6.5 12l2-2M6.5 12l2 2M17.5 12l-2-2M17.5 12l-2 2'/%3E%3C/svg%3E\") center / contain no-repeat; mask: url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Crect x='2.5' y='6' width='19' height='12' rx='2.5'/%3E%3Cpath d='M6.5 12h11M6.5 12l2-2M6.5 12l2 2M17.5 12l-2-2M17.5 12l-2 2'/%3E%3C/svg%3E\") center / contain no-repeat; }\n:root:root.ytc-mac :is(.wblock-tc-audio-button, .wblock-tc-theater-button)[data-ytc-on=\"true\"] {\n  color: #fff !important; background: rgba(255, 255, 255, 0.22) !important;\n}\n/* Panel values: the real <select> lies transparently over the drawn value and takes the click */\n:root:root.ytc-mac .wblock-tc-sponsor-menu .ytc-select > select {\n  display: block !important; position: absolute !important; inset: 0 !important;\n  width: 100% !important; height: 100% !important; margin: 0 !important; padding: 0 !important;\n  opacity: 0 !important; cursor: default !important; font-size: 13px !important;\n}\n\n/* Mac popovers (settings panel and quality menu): the material of Safari's own player\n   popovers, measured against the same paused frame with and without Safari's AirPlay popover\n   (Safari 27.2, 2x): glass ≈ 0.35 × video + 70 — a light grey frost, video blurred a few points\n   (dark video 15-35 → 38-77, bright 144 → ~122); a light 1 px rim inside a dark 1 px outline.\n   Contents sit the same distance (P) from every edge, and inner shapes are concentric with\n   the outer corner (radius R − P). */\n:root:root.ytc-mac :is(.wblock-tc-sponsor-menu, .ytc-qpop) {\n  --mac-pop-r: 18px; --mac-pop-p: 6px;\n  background: rgba(108, 108, 108, 0.65) !important;\n  -webkit-backdrop-filter: blur(8px) saturate(170%) !important;\n          backdrop-filter: blur(8px) saturate(170%) !important;\n  border: 0 !important;\n  border-radius: var(--mac-pop-r) !important;\n  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.28), 0 0 0 1px rgba(0, 0, 0, 0.5), 0 10px 30px rgba(0, 0, 0, 0.28) !important;\n  color: #fff !important;\n  font: 400 13px/16px var(--sbg-font) !important;\n}\n/* ── Mac settings panel: macOS sizes (13 pt text, 28 pt rows), even padding ── */\n:root:root.ytc-mac .wblock-tc-sponsor-menu {\n  /* WebKit blurs a larger layer's backdrop a little more (measured: 8 px came out as 8 here and\n     7 on the smaller quality menu), so 7 px makes the two read the same */\n  -webkit-backdrop-filter: blur(7px) saturate(170%) !important;\n          backdrop-filter: blur(7px) saturate(170%) !important;\n  width: 300px !important;\n  padding: var(--mac-pop-p) !important;\n}\n:root:root.ytc-mac .wblock-tc-sponsor-menu .ytc-group-start { border-top: 1px solid rgba(255, 255, 255, 0.14); margin-top: 3px; padding-top: 3px !important; }\n:root:root.ytc-mac .wblock-tc-sponsor-menu .ytc-scroll { padding: 0 10px !important; }\n:root:root.ytc-mac .wblock-tc-sponsor-menu label {\n  min-height: 28px !important; font: 400 13px/16px var(--sbg-font) !important; gap: 7px !important;\n}\n:root:root.ytc-mac .wblock-tc-sponsor-menu label:has(> input[type=\"checkbox\"]) { min-height: 30px !important; }\n:root:root.ytc-mac .wblock-tc-sponsor-menu div[style*=\"height: 1px\"] { background: rgba(255, 255, 255, 0.14) !important; height: 1px !important; margin: 3px 0 !important; }\n/* switches at the size of System Settings' (track 36 × 16, capsule thumb ≈ 21 × 13, measured\n   from a 2x screenshot), on in the system accent colour */\n:root:root.ytc-mac .wblock-tc-sponsor-menu input[type=\"checkbox\"] { zoom: 0.5714; margin-right: -2px !important; }\n:root:root.ytc-mac .wblock-tc-sponsor-menu input[type=\"checkbox\"]:checked { background-color: #0a84ff !important; background-color: AccentColor !important; }\n/* pop-up values: 13 pt, smaller chevrons, a concentric highlight under the pointer */\n:root:root.ytc-mac .wblock-tc-sponsor-menu .ytc-select { margin-right: -2px !important; border-radius: 6px !important; }\n:root:root.ytc-mac .wblock-tc-sponsor-menu .ytc-select-face {\n  /* System Settings' pop-up button (2x screenshot): near-white value, then up/down chevrons in a\n     20 pt circle with a faint fill; on hover the whole control becomes one rounded rectangle of\n     that fill and the circle merges into it */\n  position: relative;\n  height: 24px; padding: 0 30px 0 8px !important;\n  font: 400 13px/24px var(--sbg-font) !important;\n  color: rgba(255, 255, 255, 0.87) !important;\n  background: none !important;\n  border-radius: 6px !important;\n}\n:root:root.ytc-mac .wblock-tc-sponsor-menu .ytc-select-face::after {\n  content: \"\"; position: absolute; right: 2px; top: 2px; width: 20px; height: 20px; border-radius: 50%;\n  background: rgba(255, 255, 255, 0.08) url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 10 14'%3E%3Cpath d='M2 5l3-3 3 3M2 9l3 3 3-3' fill='none' stroke='%23dedede' stroke-width='1.6' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E\") center / 7px 10px no-repeat;\n}\n:root:root.ytc-mac .wblock-tc-sponsor-menu .ytc-select:has(> select:hover) .ytc-select-face { background: rgba(255, 255, 255, 0.08) !important; }\n:root:root.ytc-mac .wblock-tc-sponsor-menu .ytc-select:has(> select:hover) .ytc-select-face::after { background-color: transparent; }\n/* \"Restore Defaults\" as a macOS push button */\n:root:root.ytc-mac .wblock-tc-sponsor-menu .ytc-footer {\n  margin: 4px -10px 0 !important; padding: 8px 10px 4px !important;\n  border-top: 1px solid rgba(255, 255, 255, 0.14) !important;\n}\n:root:root.ytc-mac .wblock-tc-sponsor-menu .ytc-footer > button {\n  min-height: 22px !important; height: 22px !important; padding: 0 12px !important;\n  font: 400 13px/16px var(--sbg-font) !important; color: #fff !important;\n  background: rgba(255, 255, 255, 0.16) !important;\n  border-radius: 999px !important;\n  box-shadow: inset 0 0.5px 0 rgba(255, 255, 255, 0.2) !important;\n}\n:root:root.ytc-mac .wblock-tc-sponsor-menu .ytc-footer > button:active { background: rgba(255, 255, 255, 0.28) !important; }\n/* ── Mac quality popover ── */\n:root:root.ytc-mac .ytc-qpop {\n  --mac-pop-r: 14px; --mac-pop-p: 5px;\n  position: fixed !important; z-index: 2147483647 !important;\n  box-sizing: border-box; width: max-content; overflow-y: auto;  /* as wide as its widest choice, like a macOS menu */\n  padding: var(--mac-pop-p) !important;\n  display: flex; flex-direction: column;\n  transform-origin: 50% 0;\n}\n:root:root.ytc-mac .ytc-qitem {\n  -webkit-appearance: none; appearance: none;\n  /* a grid, not flex: WebKit sizes a flex <button> narrower than its contents */\n  display: grid; grid-template-columns: 22px auto auto; justify-content: start; align-items: center;\n  height: 24px; margin: 0; padding: 0 16px 0 0; border: 0;\n  border-radius: calc(var(--mac-pop-r) - var(--mac-pop-p));\n  background: transparent; color: #fff; outline: none;\n  font: 400 13px/16px var(--sbg-font); text-align: left; cursor: default;\n}\n:root:root.ytc-mac .ytc-qitem:focus { background: #0a84ff; background: AccentColor; color: #fff; }  /* the system accent, as macOS menus */\n:root:root.ytc-mac .ytc-qcheck { flex: 0 0 22px; height: 100%; }\n:root:root.ytc-mac .ytc-qitem[aria-checked=\"true\"] .ytc-qcheck {\n  background: currentColor;\n  -webkit-mask: url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Cpath d='M6 12.5l4 4 8-9' fill='none' stroke='black' stroke-width='2.4' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E\") 8px 50% / 11px no-repeat;\n          mask: url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Cpath d='M6 12.5l4 4 8-9' fill='none' stroke='black' stroke-width='2.4' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E\") 8px 50% / 11px no-repeat;\n}\n:root:root.ytc-mac .ytc-qlabel { flex: 1 1 auto; white-space: nowrap; }\n:root:root.ytc-mac .ytc-qsub { margin-left: 16px; color: rgba(255, 255, 255, 0.55); white-space: nowrap; }\n:root:root.ytc-mac .ytc-qitem:focus .ytc-qsub { color: rgba(255, 255, 255, 0.8); }\n/* Toolbar: \"Auto\" in secondary colour before the quality now playing */\n:root:root.ytc-mac .wblock-tc-quality-button[data-ytc-auto=\"true\"]::before {\n  content: \"Auto\"; margin-right: 5px; color: #fff;\n  font: 600 13px/1 var(--sbg-font);\n}\n/* as in the menu: \"Auto\" white, the quality it picked in grey */\n:root:root.ytc-mac .wblock-tc-quality-button[data-ytc-auto=\"true\"]::after { color: rgba(255, 255, 255, 0.55); }\n:root:root.ytc-mac .wblock-tc-quality-button[aria-expanded=\"true\"] { background: rgba(255, 255, 255, 0.22) !important; }\n\n/* Safari's controls on the Mac appear and disappear in a single frame (60 fps capture), no fade */\n:root:root.ytc-mac .wblock-tc-toolbar,\n:root:root.ytc-mac.ytc-ui-on .wblock-tc-toolbar { transition: none !important; }\n\n/* Skip notice: under the capsule while the controls show; when they go, it glides up into the\n   capsule's place, so it never hangs under an empty gap (iOS and Mac) */\n:root:root:not(.ytc-ui-on) .wblock-tc-sponsor-notice { top: var(--ytc-bar-top) !important; }\n:root:root .wblock-tc-sponsor-notice {\n  transition: opacity 0.3s ease, transform 0.3s ease, top 0.32s cubic-bezier(0.22, 1, 0.36, 1) !important;\n}\n/* Mac: the capsule and the notice let the pointer through to the video, so Safari's controls\n   stay up over them (the script routes clicks to the buttons) */\n:root:root:root:root.ytc-mac :is(.wblock-tc-toolbar, .wblock-tc-toolbar *, .wblock-tc-sponsor-notice, .wblock-tc-sponsor-notice *) { pointer-events: none !important; }\n:root:root.ytc-mac :is(.wblock-tc-quality-button, .wblock-tc-sponsor-button, .wblock-tc-live-button, .wblock-tc-audio-button, .wblock-tc-theater-button).ytc-down { color: rgba(255, 255, 255, 0.5) !important; }\n:root:root.ytc-mac .wblock-tc-sponsor-notice button.ytc-down { transform: scale(0.92); background: var(--sbg-control-press) !important; }\n";
  const HIDE_SHORTS_CSS = "ytm-reel-shelf-renderer, ytm-shorts-lockup-view-model, grid-shelf-view-model:has(ytm-shorts-lockup-view-model),\nytm-pivot-bar-item-renderer:has(.pivot-shorts), ytd-reel-shelf-renderer, ytd-rich-shelf-renderer[is-shorts],\nytd-rich-section-renderer:has(ytd-rich-shelf-renderer[is-shorts]) { display: none !important; }";
  function injectStyles() {
    tagRoot();
    if (!CONFIG.glassStyles || document.getElementById(STYLE_ID)) return;
    const root = document.head || document.documentElement;
    if (!root) return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = CSS + (CONFIG.hideShortsShelves ? '\n' + HIDE_SHORTS_CSS : '');
    root.appendChild(style);
  }
  // At document-start the page may not have an <html> element yet, so keep trying
  // until it does, then keep the stylesheet in place if YouTube rebuilds the page.
  injectStyles();
  if (!document.getElementById(STYLE_ID)) {
    const mo = new MutationObserver(() => {
      injectStyles();
      if (document.getElementById(STYLE_ID)) mo.disconnect();
    });
    mo.observe(document, { childList: true, subtree: true });
  }
  addEventListener('DOMContentLoaded', injectStyles, { once: true });
  setInterval(injectStyles, 1000);


  // ─── Tube Cleaner's menus: anchored, iOS morph, dismiss like iOS ───────
  // Tube Cleaner positions its menus itself and hides them instantly. This pins an open menu
  // over the button that opened it, grows it out of that button like an iOS 26 menu, closes it
  // on any touch outside or any page scroll (swallowing that touch so nothing underneath gets
  // pressed), and shrinks a copy back into the button on close.
  const MENU_SEL = '.wblock-tc-quality-menu, .wblock-tc-sponsor-menu';
  const POP_SEL = '.ytc-popmenu';
  const SPRING = 'linear(0, 0.1098, 0.3223, 0.5351, 0.7074, 0.831, 0.9119, 0.9606, 0.9873, 1.0002, 1.0053, 1.0063, 1.0055, 1.0041, 1.0028, 1.0017, 1.001, 1.0005, 1.0002, 1)';
  const EASE_OUT = 'cubic-bezier(0.2, 0.8, 0.2, 1)';
  const EASE_IN = 'cubic-bezier(0.4, 0, 0.7, 0.2)';
  // A menu below the buttons (iOS) has its top this far below them, less 4 pt: Safari's quality
  // menu, opened from a strip MENU_GAP - 2 pt below its button, sits 4 pt below it (measured).
  const MENU_GAP = 8;
  const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const lastScroll = new WeakMap();

  // Both menus open from the same spot: the top centre of the gear + quality button pair.
  function barRect() {
    const parts = [...document.querySelectorAll('.wblock-tc-toolbar :is(.wblock-tc-sponsor-button, .wblock-tc-quality-button, .wblock-tc-live-button)')]
      .map((b) => b.getBoundingClientRect()).filter((r) => r.width && r.height);
    if (!parts.length) return null;
    const left = Math.min(...parts.map((r) => r.left));
    const right = Math.max(...parts.map((r) => r.right));
    const top = Math.min(...parts.map((r) => r.top));
    const bottom = Math.max(...parts.map((r) => r.bottom));
    return { left, right, top, bottom, width: right - left, height: bottom - top };
  }

  const openMenus = () => [...document.querySelectorAll(MENU_SEL)]
    .filter((m) => !m.classList.contains('ytc-ghost') && m.style.display !== 'none' && m.style.display !== '');

  function closeAllMenus() {
    closePopMenu(true);
    for (const m of openMenus()) m.style.display = 'none';
    document.querySelectorAll('.wblock-tc-sponsor-button').forEach((b) => b.setAttribute('aria-expanded', 'false'));
  }

  // Scrolling the page (or anything outside a menu) dismisses menus, as on iOS.
  document.addEventListener('scroll', (e) => {
    const t = e.target;
    const inside = t && t.closest && t.closest(`${MENU_SEL}, ${POP_SEL}`);
    if (inside) {
      const m = t.closest(MENU_SEL);
      if (m && t.classList.contains('ytc-scroll')) lastScroll.set(m, t.scrollTop);
      if (pop && !t.closest(POP_SEL)) closePopMenu();
      return;
    }
    if (openMenus().length || pop) closeAllMenus();
  }, true);
  addEventListener('resize', () => { if (openMenus().length || pop) closeAllMenus(); });

  // Pin a menu over its button: top edge on the button's top, centred on it, kept on screen.
  function placeOver(menu, anchorRect, align = 'center', cap = Infinity) {
    const w = menu.offsetWidth;
    let left = align === 'right' ? anchorRect.right + 8 - w : anchorRect.left + anchorRect.width / 2 - w / 2;
    left = Math.round(Math.min(Math.max(12, left), innerWidth - w - 12));
    const top = Math.round(Math.min(Math.max(12, anchorRect.top - 4), innerHeight - 172));
    const s = menu.style;
    s.setProperty('left', `${left}px`, 'important');
    s.setProperty('top', `${top}px`, 'important');
    s.setProperty('right', 'auto', 'important');
    s.setProperty('bottom', 'auto', 'important');
    s.setProperty('max-height', `${Math.round(Math.min(cap, Math.max(160, innerHeight - top - 16)))}px`, 'important');
  }

  // Clip shape matching the anchor button, in the menu's own coordinates.
  function buttonClip(menu, a) {
    const m = menu.getBoundingClientRect();
    const t = Math.max(0, a.top - m.top);
    const l = Math.max(0, a.left - m.left);
    const r = Math.max(0, m.right - a.right);
    const b = Math.max(0, m.bottom - a.bottom);
    return `inset(${t}px ${r}px ${b}px ${l}px round ${a.height / 2}px)`;
  }
  const fullClip = (menu) => `inset(0px 0px 0px 0px round ${parseFloat(getComputedStyle(menu).borderTopLeftRadius) || 20}px)`;

  // iOS 26 menus grow out of the control that opened them: the glass starts as that control's
  // capsule, stretches into the menu on a spring with a little overshoot, and the contents
  // sharpen out of a blur as it lands. Closing runs the same path back, quicker and without
  // the bounce. Done here as a transform from the buttons' box to the menu's box, with the
  // corner radius kept in step so the shape reads as a capsule at the start.
  const MENU_SPRING = 'linear(0, 0.0585, 0.1937, 0.3591, 0.5243, 0.6716, 0.7927, 0.8856, 0.952, 0.9958, 1.0218, 1.0347, 1.0384, 1.0365, 1.0314, 1.0251, 1.0187, 1.013, 1.0083, 1.0046, 1.002, 1.0003, 0.9992, 0.9987, 0.9985, 0.9986, 0.9988, 0.999, 0.9993, 1)';
  const MENU_CLOSE = 'cubic-bezier(0.32, 0.72, 0, 1)';
  const SIZE_SPRING = 'linear(0, 0.0648, 0.2086, 0.3769, 0.5386, 0.6777, 0.7887, 0.8719, 0.9307, 0.9698, 0.9939, 1.0073, 1.0135, 1.0152, 1.0143, 1.0121, 1.0096, 1.0071, 1.005, 1.0033, 1.002, 1.0011, 1)';

  function morphFrames(el, a) {
    const m = el.getBoundingClientRect();
    const radius = parseFloat(getComputedStyle(el).borderTopLeftRadius) || 20;
    const sx = Math.min(1, Math.max(0.18, a.width / m.width));
    const sy = Math.min(1, Math.max(0.08, a.height / m.height));
    // Start centred on the buttons, scaled down to their size, about the menu's centre.
    const dx = (a.left + a.width / 2) - (m.left + m.width / 2);
    const dy = (a.top + a.height / 2) - (m.top + m.height / 2);
    const r0 = a.height / 2;
    return {
      move: [{ translate: `${dx}px ${dy}px` }, { translate: '0px 0px' }],
      size: [{ scale: `${sx} ${sy}`, borderRadius: `${r0 / sx}px / ${r0 / sy}px` }, { scale: '1 1', borderRadius: `${radius}px / ${radius}px` }],
    };
  }

  // Opening of Safari's own quality menu opened just below its button, traced per 60 fps frame
  // from a full-size capture of the phone (iOS 27, 2026-12-18), relative to the menu's resting
  // box; row k is the k-th frame from the first one that shows anything.
  //   W: width (1 = resting), centred on the menu. T/B: top and bottom edges, as fractions of the
  //   resting height from the resting top. It appears as a small, nearly clear disk ~15 % down,
  //   grows mostly downwards (the top first dips, then rises into place), overshoots ~1.4 % at
  //   the sides and ~5.5 % at the bottom, and is settled after ~370 ms.
  //   M: material, 0 = clear glass, 1 = the resting frosted glass (blur and tint build together).
  //   S: the rows' extra scale (rows start ~18 % large and settle), about the top centre.
  //   O/Z: the rows' opacity and blur (px); they come in smeared and are sharp by ~170 ms.
  const OPEN_W = [0.067, 0.191, 0.434, 0.55, 0.654, 0.736, 0.837, 0.885, 0.952, 0.99, 1.001, 1.011, 1.013, 1.014, 1.014, 1.014, 1.011, 1.009, 1.005, 1.005, 1.003, 1.001, 1];
  const OPEN_T = [0.105, 0.107, 0.134, 0.152, 0.156, 0.147, 0.132, 0.11, 0.085, 0.062, 0.043, 0.027, 0.015, 0.007, 0.001, -0.002, -0.002, -0.002, -0.002, -0.002, -0.002, -0.001, 0];
  const OPEN_B = [0.205, 0.362, 0.508, 0.662, 0.754, 0.839, 0.932, 1.005, 1.032, 1.054, 1.055, 1.055, 1.052, 1.04, 1.033, 1.026, 1.02, 1.014, 1.01, 1.006, 1.003, 1.001, 1];
  const OPEN_M = [0, 0.31, 0.47, 0.62, 0.74, 0.83, 0.89, 0.94, 0.96, 0.98, 1];
  const OPEN_S = [0.18, 0.18, 0.18, 0.18, 0.18, 0.18, 0.17, 0.15, 0.13, 0.115, 0.104, 0.09, 0.062, 0.052, 0.038, 0.028, 0.02, 0.016, 0.011, 0.008, 0.005, 0.003, 0];
  const OPEN_O = [0, 0, 0.15, 0.35, 0.55, 0.72, 0.85, 0.93, 0.97, 1];
  const OPEN_Z = [8, 8, 8, 7, 6, 5, 4, 3, 2, 1.2, 0.6, 0.2, 0];
  const ROWS_ORIGIN = 0.053; // the rows scale about a point this far down the menu (top centre)
  const at = (table, k) => table[Math.min(k, table.length - 1)];

  // The panel polish re-runs in a microtask after the panel appears, so the panel is measured
  // in the next animation frame, which is also the first frame painted after the tap (measured
  // on device: size final ~30 ms after the click, before that frame). Waiting a second frame
  // only made the menu start a frame late.
  function morphIn(menu, anchorRect) {
    if (!menu.animate) return;
    if (reducedMotion() || !anchorRect) {
      menu.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 160 });
      return;
    }
    menu.style.setProperty('opacity', '0', 'important');
    requestAnimationFrame(() => {
      menu.style.removeProperty('opacity');
      if (menu.style.display !== 'block' || !menu.isConnected) return;
      morphInNow(menu);
    });
  }

  // How elliptical Safari's menu is while it opens (1 = an ellipse filling its box, 0 = the
  // resting rounded rectangle), measured per frame from a 60 fps capture of the native
  // "Video Quality" menu (iOS 27, 2026-12-05): corner size along the 45-degree diagonal,
  // solved for the blend between the two shapes. Rows: [ms, q].
  const OPEN_ELLIPSE = [
    [0, 1], [100, 1], [117, 0.825], [133, 0.64], [150, 0.478], [167, 0.4], [183, 0.237],
    [200, 0.145], [217, 0.103], [233, 0.062], [250, 0.036], [267, 0.02], [283, 0.009],
    [300, 0.004], [317, 0],
  ];
  function openEllipse(ms) {
    for (let i = 1; i < OPEN_ELLIPSE.length; i++) {
      const [t1, q1] = OPEN_ELLIPSE[i];
      if (ms <= t1) {
        const [t0, q0] = OPEN_ELLIPSE[i - 1];
        return q0 + (q1 - q0) * (ms - t0) / (t1 - t0);
      }
    }
    return 0;
  }
  // The panel stays at full size and a clip-path cuts it to the growing shape, so its rows are
  // only ever seen inside the glass, as in Safari's menu. Where Safari's menu overshoots its
  // resting size the panel is scaled up by that few percent (a clip can't reach outside the
  // panel's own box) and the rows are counter-scaled so they follow OPEN_S only.
  // A clip-path also cuts off the panel's own shadow, so while it opens the shadow is drawn by
  // a separate layer under it that takes the same shape each frame, and the two swap at the end.
  function dropOpenShadow(menu) {
    if (menu.__ytcShadow) { menu.__ytcShadow.remove(); menu.__ytcShadow = null; }
    menu.classList.remove('ytc-opening');
  }
  function morphInNow(menu) {
    const m = menu.getBoundingClientRect();
    const R = parseFloat(getComputedStyle(menu).borderTopLeftRadius) || 31;
    const rows = menu.querySelector(':scope > .ytc-scroll');
    const n = OPEN_W.length;
    // Our first frame reaches the screen about one frame after the animation starts, so the
    // first traced frame is held for one frame.
    const FRAME = 1000 / 60;
    const total = n * FRAME;
    const px = m.left + m.width / 2;
    const py = m.top + ROWS_ORIGIN * m.height;
    const f = (v) => `${v.toFixed(2)}px`;
    const panel = [], shadow = [], content = [];
    for (let j = 0; j <= n; j++) {
      const k = Math.max(0, j - 1);
      const ms = k * FRAME;
      const w = at(OPEN_W, k) * m.width;
      const l = px - w / 2, r = px + w / 2;
      const t = m.top + at(OPEN_T, k) * m.height;
      const b = m.top + at(OPEN_B, k) * m.height;
      const h = Math.max(1, b - t);
      // box the panel occupies this frame: its own, or scaled up to hold an overshoot
      const sx = Math.max(1, w / m.width);
      const sy = Math.max(1, h / m.height);
      const bx = sx > 1 ? l : m.left;
      const by = sy > 1 ? t : m.top;
      // Shape: a true ellipse for ~100 ms, rounding off into the resting corner (OPEN_ELLIPSE).
      const q = openEllipse(ms);
      const rxs = Math.min(w / 2, R + (w / 2 - R) * q);
      const rys = Math.min(h / 2, R + (h / 2 - R) * q);
      const mat = at(OPEN_M, k);
      const offset = j / n;
      panel.push({
        offset,
        transform: `translate(${f(bx - m.left)}, ${f(by - m.top)}) scale(${sx.toFixed(4)}, ${sy.toFixed(4)})`,
        clipPath: `inset(${f((t - by) / sy)} ${f((bx + m.width * sx - r) / sx)} ${f((by + m.height * sy - b) / sy)} ${f((l - bx) / sx)} round ${f(rxs / sx)} / ${f(rys / sy)})`,
        '--ytc-blur': `${(14.5 * mat).toFixed(2)}px`,
        '--ytc-fk': `${mat.toFixed(3)}`,
      });
      const kx = w / m.width, ky = h / m.height;
      shadow.push({
        offset,
        transform: `translate(${f(l - m.left)}, ${f(t - m.top)}) scale(${kx.toFixed(4)}, ${ky.toFixed(4)})`,
        borderRadius: `${f(rxs / kx)} / ${f(rys / ky)}`,
        opacity: Math.min(1, mat * 1.6).toFixed(3),
      });
      // rows: scale s about (px, py) on screen, undoing the panel's own scale
      const sc = 1 + at(OPEN_S, k);
      content.push({
        offset,
        transform: `translate(${f((px + sc * (m.left - px) - bx) / sx)}, ${f((py + sc * (m.top - py) - by) / sy)}) scale(${(sc / sx).toFixed(4)}, ${(sc / sy).toFixed(4)})`,
        opacity: at(OPEN_O, k),
        filter: `blur(${at(OPEN_Z, k)}px)`,
      });
    }
    dropOpenShadow(menu);
    const sh = document.createElement('div');
    sh.className = 'ytc-open-shadow';
    Object.assign(sh.style, { left: `${m.left}px`, top: `${m.top}px`, width: `${m.width}px`, height: `${m.height}px` });
    menu.parentNode.insertBefore(sh, menu);
    menu.__ytcShadow = sh;
    menu.classList.add('ytc-opening');
    menu.style.setProperty('transform-origin', '0 0', 'important');
    const opts = { duration: total, easing: 'linear' };
    const anim = menu.animate(panel, opts);
    sh.animate(shadow, opts);
    if (rows) {
      rows.style.transformOrigin = `${-rows.offsetLeft}px ${-rows.offsetTop}px`;
      rows.animate(content, opts);
    }
    const end = () => { if (menu.__ytcShadow === sh) dropOpenShadow(menu); };
    anim.onfinish = end;
    anim.oncancel = end;
  }

  // Dismissal of the same menu, from the same capture: it shrinks about its own centre (a little
  // more across than down) while fading, and is gone after 5 frames. Per 60 fps frame:
  const CLOSE_SX = [1, 0.93, 0.8, 0.59, 0.46, 0.34, 0.22];
  const CLOSE_SY = [1, 1, 0.86, 0.63, 0.49, 0.36, 0.26];
  const CLOSE_O = [1, 1, 0.84, 0.5, 0.3, 0.2, 0];
  function morphOut(el, anchorRect, done) {
    if (!el.animate) { done(); return; }
    if (reducedMotion()) {
      const anim = el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 120, fill: 'forwards' });
      anim.onfinish = done;
      return anim;
    }
    dropOpenShadow(el);
    el.style.setProperty('transform-origin', '50% 50%', 'important');
    const frames = CLOSE_SX.map((sx, k) => ({ transform: `scale(${sx}, ${CLOSE_SY[k]})`, opacity: CLOSE_O[k] }));
    const anim = el.animate(frames, { duration: (CLOSE_SX.length - 1) * 1000 / 60, easing: 'linear', fill: 'forwards' });
    anim.onfinish = done;
    return anim;
  }

  // Mac: Safari's own menus in the player (the subtitles menu, measured from a 60 fps capture of
  // Safari 27.2) appear whole in a single frame and, when dismissed, fade out in place over
  // ~230 ms with no change of size. Opacity per 60 fps frame:
  const MAC_FADE = [1, 0.92, 0.78, 0.7, 0.54, 0.41, 0.25, 0.18, 0.15, 0.085, 0.054, 0.044, 0.025, 0.012, 0];
  function macFadeOut(el) {
    return el.animate(MAC_FADE.map((o) => ({ opacity: o })),
      { duration: (MAC_FADE.length - 1) * 1000 / 60, easing: 'linear', fill: 'forwards' });
  }

  // An invisible full-screen layer. It dismisses on pointerdown (no waiting for the tap to
  // finish) and stays until the finger lifts, so the rest of that touch can't reach the page.
  function createScrim(onDismiss, extraClass) {
    if (!IS_IOS) return createMacScrim(onDismiss);
    const el = document.createElement('div');
    el.className = extraClass ? `ytc-scrim ${extraClass}` : 'ytc-scrim';
    let down = false;
    let removeWhenUp = false;
    const stop = (e) => e.stopPropagation();
    ['mousedown', 'mouseup', 'touchstart', 'touchmove', 'touchend', 'dblclick', 'contextmenu', 'wheel']
      .forEach((type) => el.addEventListener(type, stop));
    el.addEventListener('click', (e) => { e.stopPropagation(); e.preventDefault(); });
    el.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      down = true;
      onDismiss(e);
    });
    const up = (e) => {
      e.stopPropagation();
      down = false;
      if (removeWhenUp) setTimeout(() => el.remove(), 300);
    };
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    document.body.appendChild(el);
    return {
      remove() {
        if (down) {
          removeWhenUp = true;
          setTimeout(() => el.remove(), 3000); // in case the lift never arrives
        } else {
          setTimeout(() => el.remove(), 300);
        }
      },
    };
  }

  // Mac: no layer over the page (Safari would take the pointer as having left the video and
  // hide its controls). Instead, while a menu is open, the first press outside it closes the
  // menu and the rest of that click is swallowed, so it presses nothing underneath.
  function createMacScrim(onDismiss) {
    let active = true;
    let swallowing = false;
    let endTimer = null;
    const inMenu = (t) => !!(t && t.closest && t.closest('.wblock-tc-sponsor-menu, .wblock-tc-quality-menu, .ytc-qpop'));
    const kill = (e) => { e.stopImmediatePropagation(); e.preventDefault(); };
    const down = (e) => {
      if (!active || swallowing || inMenu(e.target)) return;
      kill(e);
      swallowing = true;
      clearTimeout(endTimer);
      endTimer = setTimeout(finish, 1500); // in case the click never completes
      onDismiss(e);
    };
    const rest = (e) => {
      if (!swallowing) return;
      kill(e);
      if (e.type === 'click' || e.type === 'contextmenu') finish();
    };
    const TYPES = ['mousedown', 'pointerup', 'mouseup', 'click', 'dblclick', 'contextmenu'];
    function finish() {
      swallowing = false;
      clearTimeout(endTimer);
      if (!active) detach();
    }
    function detach() {
      document.removeEventListener('pointerdown', down, true);
      TYPES.forEach((t) => document.removeEventListener(t, rest, true));
    }
    document.addEventListener('pointerdown', down, true);
    TYPES.forEach((t) => document.addEventListener(t, rest, true));
    return { remove() { active = false; if (!swallowing) detach(); } };
  }

  let menuScrim = null;
  function showScrim() {
    if (!menuScrim && document.body) menuScrim = createScrim(closeAllMenus);
  }
  function hideScrim() {
    if (menuScrim) { menuScrim.remove(); menuScrim = null; }
  }

  function openTcMenu(menu) {
    endClosing(menu);
    if (menu.parentNode !== document.body) {
      menu.__ytcHome = menu.parentNode; // where Tube Cleaner keeps it (see dropOrphanMenus)
      document.body.appendChild(menu);
    }
    if (menu.matches('.wblock-tc-sponsor-menu')) polishSponsorMenu(menu);
    const rect = barRect();
    const cap = menu.matches('.wblock-tc-sponsor-menu') ? Math.min(innerHeight * 0.62, 500) : Math.min(innerHeight * 0.7, 520);
    if (!IS_IOS) {
      // Mac: a popover hanging 8 px below the button capsule, centred on it. It appears whole
      // in one frame, as Safari's own menus in the player do (see MAC_FADE).
      const bar = document.querySelector('.wblock-tc-toolbar');
      const b = bar && bar.getBoundingClientRect();
      if (b && b.width) {
        placeOver(menu, { left: b.left, right: b.right, width: b.width, top: b.bottom + 12, bottom: b.bottom + 12, height: 0 }, 'center', cap);
      }
      return;
    }
    // iOS: just below the buttons, centred on them, as on the Mac (and where Safari's own
    // menu for the quality button opens).
    if (rect && rect.width) placeOver(menu, { ...rect, top: rect.bottom + MENU_GAP }, 'center', cap);
    morphIn(menu, rect && rect.width ? rect : null);
  }

  // The real panel plays the dismissal: .ytc-closing keeps it displayed (and untappable) after
  // Tube Cleaner hides it, until the shrink ends. A clone used to play it, but laying out and
  // painting a fresh copy of the whole panel made the first frame of the close ~15–30 ms long
  // on device, so the shrink visibly jumped.
  const closing = new WeakMap();
  function endClosing(menu) {
    const c = closing.get(menu);
    if (!c) return;
    closing.delete(menu);
    c.anim && c.anim.cancel();
    menu.classList.remove('ytc-closing');
    menu.style.removeProperty('transform-origin');
  }
  function closeTcMenu(menu) {
    if (!document.body) return;
    endClosing(menu);
    for (const a of menu.getAnimations({ subtree: true })) a.cancel(); // an open still running
    menu.classList.add('ytc-closing');
    const c = {};
    closing.set(menu, c);
    const rect = barRect();
    const done = () => { if (closing.get(menu) === c) endClosing(menu); };
    if (!IS_IOS) {
      c.anim = macFadeOut(menu);
      c.anim.onfinish = done;
    } else {
      c.anim = morphOut(menu, rect && rect.width ? rect : null, done);
    }
    setTimeout(done, 700);
  }

  // ─── SponsorBlock panel: wording, switches, pop-up menus ───────────────
  // English labels rewritten in the platform's wording. Other languages are left alone.
  // Both: the master switch is named after the feature instead of a title above it, category
  // names read as what gets skipped (plural), choices are short (Skip / Skip Button / Off).
  // iOS keeps Settings' title case; the Mac uses macOS sentence case.
  const MAC_LABELS = {
    'Enable SponsorBlock': 'SponsorBlock',
    'Show Undo after automatic skips': 'Show undo after skipping',
    'Minimum segment length': 'Minimum length',
    'Disable for this video': 'Off for this video',
    'Disable on this channel': 'Off for this channel',
    'Reset defaults': 'Restore Defaults',
    'Any length': 'Any',
    'Auto skip': 'Skip',
    'Show skip button': 'Skip button',
    'Disabled': 'Off',
    'Sponsor': 'Sponsors',
    'Self-promotion': 'Self-promotion',
    'Interaction reminder': 'Interaction reminders',
    'Intro': 'Intros',
    'Outro': 'Endcards and credits',
    'Preview or recap': 'Previews and recaps',
    'Filler': 'Filler and tangents',
    'Off-topic music': 'Non-music sections',
  };
  const LABELS = {
    'Enable SponsorBlock': 'SponsorBlock',
    'Show Undo after automatic skips': 'Show Undo After Skipping',
    'Minimum segment length': 'Minimum Length',
    'Disable for this video': 'Off for This Video',
    'Disable on this channel': 'Off for This Channel',
    'Reset defaults': 'Reset to Defaults',
    'Any length': 'Any',
    'Auto skip': 'Skip',
    'Show skip button': 'Skip Button',
    'Disabled': 'Off',
    'Sponsor': 'Sponsors',
    'Self-promotion': 'Self-Promotion',
    'Interaction reminder': 'Interaction Reminders',
    'Intro': 'Intros',
    'Outro': 'Endcards and Credits',
    'Preview or recap': 'Previews and Recaps',
    'Filler': 'Filler and Tangents',
    'Off-topic music': 'Non-Music Sections',
  };
  // The skip notice names one segment ("Skipped Sponsor").
  const NOTICE_LABELS = {
    'Self-promotion': 'Self-Promotion',
    'Interaction reminder': 'Interaction Reminder',
    'Preview or recap': 'Preview or Recap',
    'Off-topic music': 'Off-Topic Music',
  };
  // Rows that no longer do anything: this script decides when the buttons show.
  const HIDDEN_ROWS = ['Hide these controls (double-tap the video to show them)'];

  function polishSponsorMenu(menu) {
    const walker = document.createTreeWalker(menu, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const text = n.nodeValue.trim();
      if (HIDDEN_ROWS.includes(text)) {
        const row = n.parentNode && n.parentNode.closest('label');
        if (row) row.classList.add('ytc-hidden-row');
      } else if ((IS_IOS ? LABELS : MAC_LABELS)[text]) {
        n.nodeValue = n.nodeValue.replace(text, (IS_IOS ? LABELS : MAC_LABELS)[text]);
      }
    }
    // Pin the title row; everything below it (Reset included) scrolls.
    const header = [...menu.children].find((c) => c.querySelector && c.querySelector('.wblock-tc-sponsor-close'));
    const footer = [...menu.children].find((c) => /border-top/.test(c.getAttribute('style') || ''));
    let sc = menu.querySelector(':scope > .ytc-scroll');
    if (!sc) {
      sc = document.createElement('div');
      sc.className = 'ytc-scroll';
    }
    for (const c of [...menu.children]) {
      if (c !== header && c !== sc) sc.appendChild(c);
    }
    if (sc.parentNode !== menu) menu.appendChild(sc);
    if (footer && footer.parentNode === sc && sc.lastElementChild !== footer) sc.appendChild(footer);
    if (header) header.classList.add('ytc-header');
    if (footer) footer.classList.add('ytc-footer');
    // The per-video switches are a group of their own.
    const perVideo = [...sc.querySelectorAll('label')].find((l) => /^Off for this video/i.test(l.textContent.trim()));
    if (perVideo) perVideo.classList.add('ytc-group-start');
    // A real tap on an <input switch> makes Safari play the system switch haptic.
    menu.querySelectorAll('input[type="checkbox"]:not([switch])').forEach((i) => i.setAttribute('switch', ''));
    // Dropdowns stay Safari's own <select> (system menu, drag to pick, haptics) behind a drawn
    // value. Safari draws a snapshot of the tapped control under its menu, and a snapshot can't
    // capture the panel's glass, which is why it came out black. So when a value is tapped, the
    // real select is moved out to the page as a 1-pixel point at that spot and opened there:
    // the menu still opens at the value, but the snapshot is one pixel instead of a black box.
    for (const sel of menu.querySelectorAll('select:not([data-ytc-native])')) {
      sel.setAttribute('data-ytc-native', '');
      const wrap = document.createElement('span');
      wrap.className = 'ytc-select';
      const face = document.createElement('button');
      face.type = 'button';
      face.className = 'ytc-select-face';
      const sync = () => {
        const opt = sel.options[sel.selectedIndex];
        face.textContent = opt ? opt.textContent : '';
        face.disabled = sel.disabled;
      };
      sel.parentNode.insertBefore(wrap, sel);
      wrap.append(face, sel);
      sync();
      sel.addEventListener('change', sync);
      sel.addEventListener('input', sync);
      new MutationObserver(sync).observe(sel, { attributes: true, attributeFilter: ['disabled'], childList: true, subtree: true, characterData: true });
      // On the Mac the real select lies transparently over the value (CSS) and takes the
      // click itself, which is the only way macOS opens its menu.
      face.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!sel.disabled && IS_IOS) openFloatingSelect(sel, face);
      });
    }
  }

  // Open a <select>'s native menu from a 1-pixel point at (x, y). Safari snapshots the select's
  // box under its menu and can't capture glass or video, so a full-size select flashes black;
  // a 1-pixel one doesn't. iOS pins the menu's corner to that point, so put it on the corner
  // of the control the menu belongs to.
  function openSelectAt(sel, x, y, w = 1, h = 1) {
    const home = sel.parentNode;
    const next = sel.nextSibling;
    const savedStyle = sel.getAttribute('style') || '';
    sel.classList.add('ytc-floating-select');
    sel.setAttribute('style', `position:fixed!important;left:${Math.round(x)}px!important;top:${Math.round(y)}px!important;` +
      `width:${Math.round(w)}px!important;max-width:${Math.round(w)}px!important;height:${Math.round(h)}px!important;`);
    document.body.appendChild(sel);
    let restored = false;
    // A tap outside the menu only gets swallowed here: iOS dismisses its own menu with its
    // normal animation and the select then loses focus, which puts everything back. Blurring
    // it from script would yank the menu away with no animation.
    const shield = createScrim(() => {
      setTimeout(() => { if (!restored && document.activeElement === sel) { sel.blur(); restore(); } }, 900);
    }, 'ytc-scrim-top');
    const restore = () => {
      if (restored) return;
      restored = true;
      sel.removeEventListener('blur', restore);
      shield.remove();
      sel.classList.remove('ytc-floating-select');
      sel.setAttribute('style', savedStyle);
      if (home && home !== document.body && home.isConnected) home.insertBefore(sel, next && next.parentNode === home ? next : null);
      else sel.remove();
    };
    sel.addEventListener('blur', restore);
    sel.addEventListener('change', () => setTimeout(() => sel.blur(), 0), { once: true });
    // Focusing a select during a tap opens Safari's menu on iOS; showPicker() covers browsers
    // that open it that way instead.
    sel.focus();
    if (document.activeElement !== sel && typeof sel.showPicker === 'function') {
      try { sel.showPicker(); } catch (_) { /* ignore */ }
    }
    // If a menu didn't open after all, put things back.
    setTimeout(() => { if (document.activeElement !== sel) restore(); }, 1200);
  }

  function polishNotice(notice) {
    const label = notice.querySelector('span');
    if (!label) return;
    const m = /^(.*) segment skipped$/.exec(label.textContent) || /^(.*) segment$/.exec(label.textContent);
    if (!m) return;
    const name = NOTICE_LABELS[m[1]] || m[1];
    label.textContent = /skipped$/.test(label.textContent) ? `Skipped ${name}` : name;
  }

  // Panel values open Safari's own menu with its right edge on the panel's right edge and its
  // top on the tapped row. Measured from screen recordings: iOS centres a select's menu
  // horizontally on the point it opens from (pushing it back on screen if needed) and puts its
  // top about 2 pt below it. So the point goes half a menu-width in from the panel's right edge.
  // A menu is at least 250 pt wide (WebKit's own figure), wider only for long choices.
  const MENU_MIN_WIDTH = 250;
  let measureCtx = null;
  function nativeMenuWidth(sel) {
    try {
      measureCtx = measureCtx || document.createElement('canvas').getContext('2d');
      measureCtx.font = '17px -apple-system, system-ui, sans-serif';
      const widest = Math.max(0, ...[...sel.options].map((o) => measureCtx.measureText(o.textContent).width));
      // checkmark column and side padding around the label
      return Math.max(MENU_MIN_WIDTH, Math.ceil(widest + 86));
    } catch (_) {
      return MENU_MIN_WIDTH;
    }
  }
  function openFloatingSelect(sel, face) {
    const panel = face.closest('.wblock-tc-sponsor-menu');
    const row = face.closest('label') || face.parentElement;
    const pr = (panel || face).getBoundingClientRect();
    const rr = (row || face).getBoundingClientRect();
    const w = Math.min(nativeMenuWidth(sel), innerWidth - 16);
    openSelectAt(sel, Math.max(w / 2 + 8, pr.right - w / 2), rr.top + 1);
  }

  // (Earlier builds drew their own submenus here; Safari's native menu is used instead.)
  const pop = null;
  function closePopMenu() {}

  if (CONFIG.glassStyles) {
    const pending = new Set();
    let scheduled = false;
    const flush = () => {
      scheduled = false;
      for (const el of pending) {
        if (!el.isConnected) continue;
        if (el.matches('.wblock-tc-sponsor-menu')) polishSponsorMenu(el);
        else polishNotice(el);
      }
      pending.clear();
    };
    const queue = (el) => {
      pending.add(el);
      if (!scheduled) { scheduled = true; queueMicrotask(flush); }
    };
    new MutationObserver((records) => {
      for (const r of records) {
        if (r.type === 'attributes') {
          const el = r.target;
          if (!el.matches || !el.matches(MENU_SEL) || el.classList.contains('ytc-ghost')) continue;
          if (el.hasAttribute('data-ytc-silent')) continue;
          const wasOpen = /display:\s*block/.test(r.oldValue || '');
          const isOpen = el.style.display === 'block';
          if (!wasOpen && isOpen) {
            openTcMenu(el);
            showScrim();
            updateUi();
          } else if (wasOpen && !isOpen) {
            closePopMenu(true);
            closeTcMenu(el);
            if (!openMenus().length) { hideScrim(); updateUi(); }
          }
        } else {
          const t = r.target;
          const menu = t.closest && t.closest('.wblock-tc-sponsor-menu:not(.ytc-ghost)');
          if (menu) queue(menu);
          for (const n of r.addedNodes) {
            if (n.nodeType === 1 && n.classList.contains('wblock-tc-sponsor-notice')) queue(n);
          }
        }
      }
    }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['style'], attributeOldValue: true });
  }

  // ─── Native menu for the quality button ────────────────────────────────
  // An invisible <select> sits on top of the quality button, so a tap opens Safari's own menu
  // (real Liquid Glass, the system grow-out animation, drag to choose, haptics, checkmark).
  // While open it is stretched over both buttons so both menus grow from the same spot.
  // Options are read from Tube Cleaner's own menus, built silently off screen, and a choice
  // is passed back by pressing the matching control there, so Tube Cleaner still does the work.
  function silently(menu, fn) {
    if (menu) menu.setAttribute('data-ytc-silent', '');
    try { fn(); } finally {
      if (menu) setTimeout(() => menu.removeAttribute('data-ytc-silent'), 0);
    }
  }
  const liveMenu = (sel) => [...document.querySelectorAll(sel)].find((m) => !m.classList.contains('ytc-ghost'));
  const tcQualityMenu = () => liveMenu('.wblock-tc-quality-menu');
  const isChosen = (b) => /79, 195, 247|4fc3f7/i.test(b.getAttribute('style') || '');

  // build() returns entries: { text, checked, run, group } (group = section title, optional).
  function nativeMenuOver(btn, label, build) {
    if (!btn || !btn.parentNode || btn.parentNode.querySelector(':scope > .ytc-native-select')) return;
    const sel = document.createElement('select');
    sel.className = 'ytc-native-select';
    sel.setAttribute('aria-label', label);
    let runs = [];
    const refresh = () => {
      const entries = build() || [];
      sel.textContent = '';
      runs = [];
      let group = null;
      let groupName;
      for (const e of entries) {
        if (e.group !== groupName) {
          groupName = e.group;
          group = null;
          if (groupName) {
            group = document.createElement('optgroup');
            group.label = groupName;
            sel.appendChild(group);
          }
        }
        const opt = document.createElement('option');
        opt.value = String(runs.length);
        opt.textContent = e.text;
        opt.selected = !!e.checked;
        (group || sel).appendChild(opt);
        runs.push(e.run);
      }
    };
    const stretch = () => {
      const bar = barRect();
      const host = sel.parentNode.getBoundingClientRect();
      if (!bar) return;
      Object.assign(sel.style, {
        inset: 'auto', left: `${bar.left - host.left}px`, top: `${bar.top - host.top}px`,
        width: `${bar.width}px`, height: `${bar.height}px`,
      });
    };
    const unstretch = () => { sel.style.cssText = ''; };
    for (const type of ['pointerdown', 'touchstart', 'mousedown']) {
      sel.addEventListener(type, (e) => { e.stopPropagation(); refresh(); if (IS_IOS) stretch(); }, { passive: true });
    }
    // The Mac menu opens on mousedown, so have the choices ready when the pointer arrives too.
    if (!IS_IOS) sel.addEventListener('pointerenter', () => { try { refresh(); } catch (_) { /* ignore */ } });
    // While Safari's menu is up, a layer over the page swallows the tap that dismisses it,
    // so that tap doesn't also press whatever is underneath (or toggle the video controls).
    let shield = null;
    const dropShield = () => { if (shield) { shield.remove(); shield = null; } };
    // (macOS pop-up menus swallow the dismissing click themselves.)
    if (IS_IOS) sel.addEventListener('focus', () => { if (!shield) shield = createScrim(() => { sel.blur(); dropShield(); }, 'ytc-scrim-top'); });
    sel.addEventListener('blur', dropShield);
    sel.addEventListener('blur', unstretch);
    // If the menu never opened (finger slid off, tap cancelled), don't leave it covering the other button.
    const settle = () => setTimeout(() => { if (document.activeElement !== sel) unstretch(); }, 700);
    for (const type of ['pointerdown', 'pointerup', 'pointercancel', 'touchend', 'touchcancel']) sel.addEventListener(type, settle, { passive: true });
    sel.addEventListener('click', (e) => e.stopPropagation());
    sel.addEventListener('change', () => {
      const run = runs[Number(sel.value)];
      sel.blur();
      unstretch();
      if (run) setTimeout(run, 0);
    });
    btn.parentNode.appendChild(sel);
  }

  function qualityEntries() {
    const btn = document.querySelector('.wblock-tc-quality-button');
    let menu = tcQualityMenu();
    let items = [];
    silently(menu, () => {
      btn.click(); // Tube Cleaner rebuilds and shows its menu
      menu = tcQualityMenu();
      items = menu ? [...menu.querySelectorAll('button')] : [];
      if (menu) menu.style.display = 'none';
    });
    return items.map((item) => ({
      text: item.textContent,
      checked: isChosen(item),
      run: () => silently(tcQualityMenu(), () => item.click()),
    }));
  }

  // A tap on the quality button opens Safari's menu pinned at the buttons' top-left corner,
  // instead of Tube Cleaner's own menu.
  let passThrough = false;
  let qualitySelect = null;
  function openQualityMenu() {
    passThrough = true;
    let entries = [];
    try { entries = qualityEntries(); } finally { passThrough = false; }
    if (!entries.length) return false;
    if (!qualitySelect) {
      qualitySelect = document.createElement('select');
      qualitySelect.className = 'ytc-quality-select';
      qualitySelect.setAttribute('aria-label', 'Video quality');
      qualitySelect.addEventListener('change', () => {
        const run = qualitySelect._runs && qualitySelect._runs[Number(qualitySelect.value)];
        if (run) setTimeout(() => { passThrough = true; try { run(); } finally { passThrough = false; } }, 0);
      });
    }
    qualitySelect.textContent = '';
    qualitySelect._runs = entries.map((e) => e.run);
    // Plain list, no section title above the choices.
    entries.forEach((e, i) => {
      const opt = document.createElement('option');
      opt.value = String(i);
      opt.textContent = e.text;
      opt.selected = !!e.checked;
      qualitySelect.appendChild(opt);
    });
    // Opened from a 1-pixel-tall strip just under the quality button, as wide as the button:
    // iOS centres its menu on that strip and puts the menu's top ~2 pt below it, so the menu
    // comes in directly below its button, level with the settings panel. The snapshot iOS
    // draws under its menu is then a single line of pixels rather than a black box.
    const q = document.querySelector('.wblock-tc-quality-button').getBoundingClientRect();
    openSelectAt(qualitySelect, q.left, q.bottom + MENU_GAP - 2, Math.max(1, q.width), 1);
    return true;
  }
  document.addEventListener('click', (e) => {
    // iOS only: on the Mac a transparent <select> over the button takes the click instead
    // (this route focuses a select, which opens nothing on the Mac and left its shield up).
    if (passThrough || !CONFIG.nativeMenus || !IS_IOS) return;
    const btn = e.target && e.target.closest && e.target.closest('.wblock-tc-quality-button');
    if (!btn || !e.isTrusted) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    openQualityMenu();
  }, true);
  function setupNativeMenus() {
    if (IS_IOS) {
      // Left from older versions: an invisible select laid over the button. Remove it.
      document.querySelectorAll('.wblock-tc-toolbar .ytc-native-select').forEach((el) => el.remove());
    } else {
      // Mac: the quality menu is a popover below the button (macOS pop-up menus can only open
      // over their button), so the transparent select of 4.28-4.30 goes.
      document.querySelectorAll('.wblock-tc-toolbar .ytc-native-select').forEach((el) => el.remove());
    }
    try { setupQualityTrack(); } catch (_) { /* never break the main loop */ }
  }

  // ─── Mac: optional ceiling for Auto (CONFIG.autoMaxQuality) ─────────────
  const YT_QUALITY = { '4K': 'hd2160', '2160p': 'hd2160', '1440p': 'hd1440', '1080p': 'hd1080', '720p': 'hd720',
    '480p': 'large', '360p': 'medium', '240p': 'small', '144p': 'tiny' };
  let autoCapVideo = null;
  function applyAutoCap(force) {
    const cap = YT_QUALITY[CONFIG.autoMaxQuality];
    if (IS_IOS || !cap) return;
    const p = document.getElementById('movie_player');
    const q = document.querySelector('.wblock-tc-quality-button');
    if (!p || typeof p.setPlaybackQualityRange !== 'function' || !q) return;
    const auto = macPreferred ? macPreferred === 'Auto' : /^Auto/.test(q.textContent.trim());
    const id = (p.getVideoData && p.getVideoData().video_id) || location.href;
    if (!auto || (!force && id === autoCapVideo)) return;
    autoCapVideo = id;
    // Tube Cleaner's own route for capping YouTube's adaptive stream (what it does for a saved quality)
    for (const ms of [0, 800, 2500]) setTimeout(() => { try { p.setPlaybackQualityRange('tiny', cap); } catch (_) { /* ignore */ } }, ms);
  }

  // ─── Mac: quality popover below its button ─────────────────────────────
  // Same glass as the settings popover, drawn like a macOS menu: checkmark column, rows that
  // highlight in the accent colour under the pointer, the quality now playing in grey next to
  // Auto. Arrow keys and Return choose; Escape or a click elsewhere closes it.
  let macPop = null;
  let macScrim = null;
  function closeMacQuality(animate = true) {
    const pop = macPop;
    if (!pop) return;
    macPop = null;
    if (macScrim) { macScrim.remove(); macScrim = null; }
    document.querySelectorAll('.wblock-tc-quality-button').forEach((b) => b.setAttribute('aria-expanded', 'false'));
    updateUi();
    if (!animate || !pop.animate) { pop.remove(); return; }
    pop.style.pointerEvents = 'none';
    macFadeOut(pop).onfinish = () => pop.remove();
    setTimeout(() => pop.remove(), 400); // in case the page is too busy to finish the fade on time
  }
  function openMacQuality(btn) {
    let entries = [];
    passThrough = true;
    try { entries = qualityEntries(); } finally { passThrough = false; }
    if (!entries.length) return;
    closeAllMenus();
    const chosen = entries.find((e) => e.checked);
    if (chosen) macPreferred = /^Auto$/i.test(chosen.text) ? 'Auto' : chosen.text;
    const playing = btn.getAttribute('data-ytc-auto') === 'true' ? (btn.getAttribute('data-ytc-label') || '') : '';
    const pop = document.createElement('div');
    pop.className = 'ytc-qpop';
    pop.setAttribute('role', 'menu');
    pop.setAttribute('aria-label', 'Video quality');
    const items = entries.map((e) => {
      const it = document.createElement('button');
      it.type = 'button';
      it.className = 'ytc-qitem';
      it.setAttribute('role', 'menuitemradio');
      it.setAttribute('aria-checked', e.checked ? 'true' : 'false');
      const check = document.createElement('span'); check.className = 'ytc-qcheck';
      const label = document.createElement('span'); label.className = 'ytc-qlabel'; label.textContent = e.text;
      it.append(check, label);
      if (/^Auto$/i.test(e.text) && playing) {
        const sub = document.createElement('span'); sub.className = 'ytc-qsub'; sub.textContent = playing;
        it.append(sub);
      }
      it.addEventListener('click', (ev) => {
        ev.preventDefault(); ev.stopPropagation();
        macPreferred = /^Auto$/i.test(e.text) ? 'Auto' : e.text;
        syncMacToolbar(); // the label changes now, not when the new stream arrives
        closeMacQuality();
        setTimeout(() => {
          passThrough = true; try { e.run(); } finally { passThrough = false; }
          syncMacToolbar();
          if (macPreferred === 'Auto') applyAutoCap(true);
        }, 0);
      });
      it.addEventListener('pointerenter', () => it.focus({ preventScroll: true }));
      return it;
    });
    pop.append(...items);
    document.body.appendChild(pop);
    const bar = (btn.closest('.wblock-tc-toolbar') || btn).getBoundingClientRect();
    const b = btn.getBoundingClientRect();
    const w = pop.offsetWidth;
    const left = Math.min(Math.max(8, b.left + b.width / 2 - w / 2), innerWidth - w - 8);
    pop.style.left = `${Math.round(left)}px`;
    pop.style.top = `${Math.round(bar.bottom + 8)}px`;
    pop.style.maxHeight = `${Math.max(120, innerHeight - bar.bottom - 24)}px`;
    pop.addEventListener('keydown', (ev) => {
      const i = items.indexOf(document.activeElement);
      if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
        ev.preventDefault();
        const n = ev.key === 'ArrowDown' ? (i + 1) % items.length : (i - 1 + items.length) % items.length;
        items[n].focus({ preventScroll: true });
      } else if (ev.key === 'Escape') {
        ev.preventDefault(); closeMacQuality();
      }
    });
    macPop = pop;
    // A click anywhere else only closes it (the same invisible layer as the settings panel's).
    macScrim = createScrim(() => closeMacQuality());
    btn.setAttribute('aria-expanded', 'true');
    updateUi();
    (items.find((it) => it.getAttribute('aria-checked') === 'true') || items[0]).focus({ preventScroll: true });
  }
  if (!IS_IOS) {
    document.addEventListener('click', (e) => {
      const btn = e.target && e.target.closest && e.target.closest('.wblock-tc-quality-button');
      if (!btn || !e.isTrusted || passThrough) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (macPop) closeMacQuality(); else openMacQuality(btn);
    }, true);
    document.addEventListener('keydown', (e) => { if (macPop && e.key === 'Escape') closeMacQuality(); }, true);

    // The capsule and the skip notice let the pointer through to the video (CSS), so Safari
    // keeps treating the pointer as over the video and its controls stay in step with ours.
    // A click inside them is caught here before the video sees it (no play/pause, no full
    // screen on double-click) and handed to the button under it; hover and press are drawn
    // with classes, since :hover/:active no longer reach them.
    const zones = () => {
      const out = [];
      const bar = document.querySelector('.wblock-tc-toolbar');
      if (bar && document.documentElement.classList.contains('ytc-ui-on') && !document.documentElement.classList.contains('ytc-fullscreen')) out.push(bar);
      for (const n of document.querySelectorAll('.wblock-tc-sponsor-notice')) {
        if (n.isConnected && n.style.opacity !== '0') out.push(n);
      }
      return out;
    };
    const within = (el, x, y) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
    };
    const BTN = '.wblock-tc-quality-button, .wblock-tc-sponsor-button, .wblock-tc-audio-button, .wblock-tc-theater-button, .wblock-tc-live-button, .wblock-tc-sponsor-notice button';
    const buttonAt = (zone, x, y) => [...zone.querySelectorAll(BTN)].find((b) => b.offsetParent !== null && within(b, x, y)) || null;
    let pressed = null;
    let hot = null;
    const setClass = (el, cls, on) => { if (el) el.classList.toggle(cls, on); };
    const route = (e) => {
      if (e.isTrusted === false) return;
      const zone = zones().find((z) => within(z, e.clientX, e.clientY));
      if (!zone) {
        if (e.type === 'pointerup' || e.type === 'mouseup') { setClass(pressed, 'ytc-down', false); pressed = null; }
        return;
      }
      e.stopImmediatePropagation();
      e.preventDefault();
      const btn = buttonAt(zone, e.clientX, e.clientY);
      if (e.type === 'pointerdown') { pressed = btn; setClass(btn, 'ytc-down', true); }
      else if (e.type === 'pointerup') setClass(pressed, 'ytc-down', false);
      else if (e.type === 'click') {
        const target = btn && btn === pressed ? btn : null;
        pressed = null;
        if (!target || target.disabled) return;
        if (target.matches('.wblock-tc-quality-button')) { if (macPop) closeMacQuality(); else openMacQuality(target); }
        else target.click();
      }
    };
    for (const t of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click', 'dblclick', 'contextmenu']) document.addEventListener(t, route, true);
    document.addEventListener('pointermove', (e) => {
      const zone = zones().find((z) => within(z, e.clientX, e.clientY));
      const btn = zone ? buttonAt(zone, e.clientX, e.clientY) : null;
      if (btn !== hot) { setClass(hot, 'ytc-hot', false); hot = btn; setClass(hot, 'ytc-hot', true); }
    }, true);
  }

  // ─── Mac toolbar: one glass capsule of icon buttons ────────────────────
  // Tube Cleaner writes state as text ("Audio"/"Video", "Auto (1080p)") and colours; the Mac
  // capsule shows icons, so the state is copied to attributes the CSS draws from.
  let macObserver = null;
  let macObservedBar = null;
  let macPreferred = null; // the choice made in the quality popover ('Auto', '720p', ...)
  let lastPlaying = '';
  function syncMacToolbar() {
    const bar = document.querySelector('.wblock-tc-toolbar');
    if (!bar) return;
    const set = (el, name, v) => { if (el && el.getAttribute(name) !== v) el.setAttribute(name, v); };
    const audio = bar.querySelector('.wblock-tc-audio-button');
    if (audio) {
      const on = audio.textContent.trim() === 'Video'; // Tube Cleaner offers "Video" while audio-only is on
      set(audio, 'data-ytc-on', on ? 'true' : 'false');
      set(audio, 'aria-pressed', on ? 'true' : 'false');
      set(audio, 'aria-label', 'Audio only');
      set(audio, 'title', on ? 'Audio only: on' : 'Audio only: off');
    }
    const theater = bar.querySelector('.wblock-tc-theater-button');
    if (theater) {
      // YouTube's own flag, which flips at once (Tube Cleaner refreshes its button every 2 s)
      const flexy = bar.closest('ytd-watch-flexy') || document.querySelector('ytd-watch-flexy');
      const on = !!flexy && flexy.hasAttribute('theater');
      set(theater, 'data-ytc-on', on ? 'true' : 'false');
      set(theater, 'aria-pressed', on ? 'true' : 'false');
      set(theater, 'aria-label', 'Theater mode');
    }
    // Re-sync the moment something changes, not on the next tick.
    if (bar !== macObservedBar) {
      macObservedBar = bar;
      if (macObserver) macObserver.disconnect();
      macObserver = new MutationObserver(syncMacToolbar);
      macObserver.observe(bar, { subtree: true, childList: true, characterData: true });
      const flexy = document.querySelector('ytd-watch-flexy');
      if (flexy) macObserver.observe(flexy, { attributes: true, attributeFilter: ['theater'] });
    }
    const quality = bar.querySelector('.wblock-tc-quality-button');
    if (quality) {
      // Tube Cleaner's text is the quality *playing* ("Auto (480p)", or "480p" until a newly
      // picked quality arrives), so a pick shows at once from what was picked.
      const t = quality.textContent.trim();
      const m = /^Auto \((.+)\)$/.exec(t);
      const auto = macPreferred ? macPreferred === 'Auto' : /^Auto/.test(t);
      // A new video briefly reports no quality (or a placeholder) while Tube Cleaner rebuilds its
      // button; keep showing the last real one until a new one is known, so the label never blinks.
      let playing = m ? m[1] : (t === 'Auto' ? '' : t);
      if (auto) { if (playing) lastPlaying = playing; else playing = lastPlaying; }
      set(quality, 'data-ytc-label', auto ? playing : (macPreferred || t));
      set(quality, 'data-ytc-auto', auto ? 'true' : 'false');
    }
  }

  // ─── "Video Quality" submenu in Safari's own ⋯ player menu ─────────────
  // Safari builds a native submenu in its ⋯ menu from the video's chapters track: the track's
  // label is the submenu title and each cue is an item (MediaControlsHost.cpp). So a chapters
  // track labelled "Video Quality" with one cue per quality gives a real iOS submenu, with the
  // native expand-in-place transition. Picking a chapter makes Safari seek to that cue's start,
  // so the cues sit within half a second of where the video is, 0.05 s apart; the seek target
  // tells which one was picked, and the video is put back where it was.
  // Safari only lists the first chapters track by name, so on videos that have real chapters
  // (Tube Cleaner's "Chapters" track) those win and this one stays out of the way.
  const QT_STEP = 0.05;
  let qTrackEl = null;
  let qTexts = [];
  let qKey = '';
  let qBase = -1;
  const qRecentBases = []; // [base, wall-clock ms]
  let qLastTime = 0;
  let qLastAt = 0;
  let qVideo = null;
  let qTriedAt = 0;

  function qualityVideo() {
    return document.querySelector('.wblock-tc-native video, #movie_player video, video.html5-main-video');
  }

  function refreshQualityTexts(force) {
    const btn = document.querySelector('.wblock-tc-quality-button');
    if (!btn) return false;
    const key = `${location.href}|${btn.textContent}`;
    if (!force && key === qKey && qTexts.length) return false;
    // Reading the list means opening Tube Cleaner's menu out of sight; don't retry too often.
    if (!force && Date.now() - qTriedAt < 4000) return false;
    qTriedAt = Date.now();
    let entries = [];
    passThrough = true;
    try { entries = qualityEntries(); } catch (_) { entries = []; } finally { passThrough = false; }
    if (!entries.length) return false;
    qKey = key;
    qTexts = entries.map((e) => ({ text: e.text.trim(), checked: e.checked }));
    qBase = -1; // rebuild cues
    return true;
  }

  function onQualitySeek() {
    const v = qVideo;
    if (!v || !qTexts.length) return;
    const t = v.currentTime;
    const now = Date.now();
    for (const [base, at] of qRecentBases) {
      if (now - at > 120000) continue;
      const k = (t - base) / QT_STEP;
      const i = Math.round(k) - 1;
      if (i < 0 || i >= qTexts.length || Math.abs(k - Math.round(k)) > 0.04) continue;
      const wanted = qTexts[i].text;
      // Put the video back where it was (it only moved because Safari treats this as a chapter).
      const back = qLastTime + (v.paused ? 0 : (now - qLastAt) / 1000);
      if (Math.abs(back - t) > 0.6) { try { v.currentTime = back; } catch (_) { /* ignore */ } }
      setTimeout(() => {
        let entries = [];
        passThrough = true;
        try { entries = qualityEntries(); } finally { passThrough = false; }
        const hit = entries.find((e) => e.text.trim() === wanted);
        if (hit) { passThrough = true; try { hit.run(); } finally { passThrough = false; } }
        setTimeout(() => refreshQualityTexts(true), 400);
      }, 0);
      return;
    }
  }

  function setupQualityTrack() {
    if (!CONFIG.nativeMenus || !document.querySelector('.wblock-tc-quality-button')) return;
    const v = qualityVideo();
    if (!v) return;
    if (v !== qVideo) {
      if (qVideo) qVideo.removeEventListener('seeking', onQualitySeek, true);
      qVideo = v;
      v.addEventListener('seeking', onQualitySeek, true);
      qBase = -1;
    }
    if (!v.seeking) { qLastTime = v.currentTime; qLastAt = Date.now(); }
    if (!qTrackEl || !qTrackEl.isConnected || qTrackEl.parentNode !== v) {
      if (qTrackEl && qTrackEl.isConnected) qTrackEl.remove();
      const el = document.createElement('track');
      el.kind = 'chapters';
      el.label = 'Video Quality';
      el.srclang = 'en';
      // Marked like Tube Cleaner's own chapters track, which it lets onto the video.
      el.setAttribute('data-wblock-native-chapters', '1');
      el.setAttribute('data-ytc-quality', '1');
      try { el.src = URL.createObjectURL(new Blob(['WEBVTT\n\n'], { type: 'text/vtt' })); } catch (_) { /* cues are added by script anyway */ }
      try { v.appendChild(el); } catch (_) { return; }
      qTrackEl = el;
      qBase = -1;
    }
    const track = qTrackEl.track;
    if (!track) return;
    if (track.mode !== 'hidden') track.mode = 'hidden';
    refreshQualityTexts(false);
    if (!qTexts.length || v.seeking || !(v.duration > 1)) return;
    const base = Math.floor(v.currentTime);
    if (base === qBase && track.cues && track.cues.length === qTexts.length) return;
    if (base + QT_STEP * (qTexts.length + 1) > v.duration) return;
    qBase = base;
    qRecentBases.unshift([base, Date.now()]);
    qRecentBases.length = Math.min(qRecentBases.length, 200);
    try {
      for (const c of [...(track.cues || [])]) track.removeCue(c);
      qTexts.forEach((q, i) => {
        const start = base + QT_STEP * (i + 1);
        track.addCue(new VTTCue(start, start + QT_STEP / 2, q.checked ? `${q.text}  ✓` : q.text));
      });
    } catch (_) { /* ignore */ }
  }

  // iOS Safari only shows :active (the pressed highlight) on pages that listen for touches.
  document.addEventListener('touchstart', () => {}, { passive: true, capture: true });

  // ─── Show and hide the buttons exactly when Safari's controls do ───────
  // Safari doesn't expose whether its controls are showing, so this keeps a model of them
  // using the same rules as WebKit's own media controls (auto-hide-controller.js):
  //   • shown while paused; while playing they fade 4 s after the last touch on the video
  //   • a tap on the video toggles them, except a tap on one of Safari's controls
  //   • fade in 0.1 s, fade out 0.25 s
  // Only touches that land on the video itself feed the model, because those are the only
  // ones Safari sees. Our own buttons and menus never flip it, so the two can't drift apart.
  // Same on the Mac: measured 4.2 s from the last pointer move to the frame Safari's controls
  // went (Safari 27.2, 60 fps capture), i.e. WebKit's 4 s plus a frame.
  const AUTO_HIDE_MS = 4000;
  let safariShown = true;
  let safariTimer = null;
  let safariDown = 0;
  let tapStart = null;
  let nextTapCanFade = false;
  let hoveringBar = false;
  let fullscreen = false;
  let preHiding = false;

  const activeVideo = () => getVideo(getPlayer());
  const isVideoTarget = (e) => !!e.target && e.target.tagName === 'VIDEO';
  const safariCanFade = () => {
    const v = activeVideo();
    return !!v && !v.paused && !v.ended;
  };

  function updateUi() {
    const on = !fullscreen && (safariShown || hoveringBar || openMenus().length > 0 || !!macPop);
    const root = document.documentElement;
    if (!root) return;
    root.classList.toggle('ytc-ui-on', on);
    root.classList.toggle('ytc-fullscreen', fullscreen || preHiding);
  }
  function setSafariShown(on) {
    safariShown = on;
    resetSafariTimer();
    updateUi();
  }
  function resetSafariTimer() {
    clearTimeout(safariTimer);
    if (!safariShown || !safariCanFade()) return;
    safariTimer = setTimeout(() => {
      if (safariCanFade() && !safariDown) { safariShown = false; updateUi(); }
    }, AUTO_HIDE_MS);
  }

  // Where Safari draws its inline controls: the top-left and top-right clusters, the bottom
  // bar, and the skip / play / skip group in the middle. Gaps between them are not controls.
  function inSafariControls(x, y) {
    const v = activeVideo();
    if (!v) return false;
    const r = v.getBoundingClientRect();
    if (!IS_IOS) {
      // Mac: 46 pt capsules 6 pt in from the edges — full screen + PiP top left, volume top
      // right, the transport bar along the bottom; nothing in the middle.
      const top = y - r.top < 58 && (x - r.left < 94 || r.right - x < 203);
      const bottom = r.bottom - y < 58 && x - r.left > 60 && r.right - x > 60;
      return top || bottom;
    }
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    const top = y - r.top < 44 && (x - r.left < 100 || r.right - x < 64);
    const bottom = r.bottom - y < 56;
    const middle = Math.abs(x - cx) < 110 && Math.abs(y - cy) < 34;
    return top || bottom || middle;
  }

  // Safari's full-screen and picture-in-picture buttons sit at the top left. Hide our row the
  // moment one is tapped, before Safari's zoom starts, instead of waiting for its event.
  function onSafariFullscreenButtons(x, y) {
    const v = activeVideo();
    if (!v) return false;
    const r = v.getBoundingClientRect();
    return IS_IOS ? (y - r.top < 44 && x - r.left < 100) : (y - r.top < 58 && x - r.left < 94);
  }
  // Mac: leaving the video from Safari's volume capsule leaves Safari's controls up (measured:
  // still showing 4.4 s later) until the pointer comes back over the video.
  function onSafariVolume(x, y) {
    const v = activeVideo();
    if (!v || IS_IOS) return false;
    const r = v.getBoundingClientRect();
    return y - r.top < 58 && r.right - x < 203;
  }
  let leftFromVolume = false;
  let preHideTimer = null;
  function preHideForFullscreen() {
    preHiding = true;
    updateUi();
    clearTimeout(preHideTimer);
    // If full screen / PiP didn't actually start, bring the row back.
    preHideTimer = setTimeout(() => { preHiding = false; updateUi(); }, 1200);
  }

  document.addEventListener('pointerdown', (e) => {
    if (!isVideoTarget(e)) return;
    safariDown++;
    nextTapCanFade = safariShown;
    tapStart = { x: e.clientX, y: e.clientY };
    if (e.pointerType === 'mouse') { safariShown = true; updateUi(); }
    clearTimeout(safariTimer);
  }, true);
  const pointerEnd = (e) => {
    if (!tapStart) return;
    safariDown = Math.max(0, safariDown - 1);
    const isTap = e.type === 'pointerup' && Math.hypot(e.clientX - tapStart.x, e.clientY - tapStart.y) < 12;
    tapStart = null;
    if (isTap && nextTapCanFade && onSafariFullscreenButtons(e.clientX, e.clientY)) preHideForFullscreen();
    if (isTap && e.pointerType !== 'mouse') setSafariShown(!(nextTapCanFade && !inSafariControls(e.clientX, e.clientY)));
    else resetSafariTimer();
  };
  document.addEventListener('pointerup', pointerEnd, true);
  document.addEventListener('pointercancel', pointerEnd, true);
  document.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse') return;
    const bar = e.target && e.target.closest && e.target.closest('.wblock-tc-toolbar');
    if (!!bar !== hoveringBar) { hoveringBar = !!bar; updateUi(); }
    if (isVideoTarget(e)) {
      leftFromVolume = onSafariVolume(e.clientX, e.clientY);
      if (!safariShown) setSafariShown(true);
      else if (inSafariControls(e.clientX, e.clientY)) clearTimeout(safariTimer);
      else resetSafariTimer();
    } else if (!bar && safariShown && safariCanFade()) {
      if (leftFromVolume) { clearTimeout(safariTimer); return; } // Safari's stay up, see onSafariVolume
      safariShown = false; // Safari hides at once when the mouse leaves the video
      updateUi();
    }
  }, true);
  // Mac: the pointer leaving the window takes Safari's controls away at once, too.
  if (!IS_IOS) {
    document.addEventListener('pointerout', (e) => {
      if (e.pointerType !== 'mouse' || e.relatedTarget) return;
      hoveringBar = false;
      if (safariShown && safariCanFade() && !leftFromVolume) { safariShown = false; clearTimeout(safariTimer); }
      updateUi();
    }, true);
  }
  // Media events don't bubble, but capture listeners on the document still see them.
  for (const type of ['pause', 'ended', 'emptied']) document.addEventListener(type, () => setSafariShown(true), true);
  for (const type of ['play', 'playing']) document.addEventListener(type, resetSafariTimer, true);

  // Full screen: hide at once on the way in; Safari shows its controls again on the way out.
  function setFullscreen(on) {
    if (fullscreen === on) return;
    fullscreen = on;
    if (on) {
      closeAllMenus();
      watchFullscreenExit();
    } else {
      preHiding = false;
      clearTimeout(preHideTimer);
      // Safari's controls just appear when the video comes back, so ours do too: no fade.
      const root = document.documentElement;
      root.classList.add('ytc-instant');
      setTimeout(() => root.classList.remove('ytc-instant'), 400);
      setSafariShown(true);
    }
    updateUi();
  }
  // Safari's end-of-full-screen event arrives after its exit animation. Watch the video's own
  // state every frame instead, so the buttons return the moment the exit starts.
  function watchFullscreenExit() {
    let seen = false;
    const started = Date.now();
    const tick = () => {
      if (!fullscreen) return;
      const v = activeVideo();
      const still = (v && (v.webkitDisplayingFullscreen || (v.webkitPresentationMode && v.webkitPresentationMode !== 'inline')))
        || document.fullscreenElement || document.webkitFullscreenElement;
      if (still) seen = true;
      // Only trust "not full screen" after having seen it on, or after a second as a fallback.
      if (!still && (seen || Date.now() - started > 1000)) { setFullscreen(false); return; }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(() => requestAnimationFrame(tick));
  }
  for (const type of ['webkitbeginfullscreen', 'enterpictureinpicture']) document.addEventListener(type, () => setFullscreen(true), true);
  for (const type of ['webkitendfullscreen', 'leavepictureinpicture']) document.addEventListener(type, () => setFullscreen(false), true);
  for (const type of ['fullscreenchange', 'webkitfullscreenchange']) {
    document.addEventListener(type, () => setFullscreen(!!(document.fullscreenElement || document.webkitFullscreenElement)), true);
  }
  document.addEventListener('webkitpresentationmodechanged', (e) => {
    const mode = e.target && e.target.webkitPresentationMode;
    if (mode) setFullscreen(mode !== 'inline');
  }, true);

  if (document.documentElement) updateUi();
  else addEventListener('DOMContentLoaded', updateUi, { once: true });


  // ─── Status toast ──────────────────────────────────────────────────────
  // Once per update: "YouTube Clean x.y is running". Every load, if an older copy of this
  // script is also running (it fights over the player): a warning to remove it.
  function toast(text) {
    const show = () => {
      const t = document.createElement('div');
      t.className = 'ytc-toast';
      t.textContent = text;
      document.body.appendChild(t);
      setTimeout(() => t.remove(), 4000);
    };
    document.body ? show() : addEventListener('DOMContentLoaded', show, { once: true });
  }
  setTimeout(() => {
    // Old copies set this flag, or force native controls while this version leaves them off.
    if (window.__ytCleanLoaded) olderCopySeen = true;
    if (!CONFIG.nativePlayer && document.documentElement.classList.contains('ytc-native-on')) olderCopySeen = true;
    if (olderCopySeen) {
      toast('Remove the older YouTube Clean copy');
      return;
    }
    if (!CONFIG.statusToast) return;
    try {
      if (localStorage.getItem('ytc-toast-version') !== VERSION) {
        localStorage.setItem('ytc-toast-version', VERSION);
        toast(`YouTube Clean ${VERSION} is running`);
      }
    } catch (_) { /* ignore */ }
  }, 2500);
})();
