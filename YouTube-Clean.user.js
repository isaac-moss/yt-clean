// ==UserScript==
// @name         YouTube Clean (iOS)
// @namespace    io.github.isaac-moss.yt-clean
// @version      4.3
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
    // Shows a short confirmation once after each update of this script.
    statusToast: true,
  };
  const VERSION = '4.3';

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
  const CSS = "  ytm-promoted-sparkles-web-renderer, ytm-promoted-video-renderer, ytm-companion-ad-renderer,\n  ytm-companion-slot, ad-slot-renderer, ytm-ad-slot-renderer, ytm-promoted-sparkles-text-search-renderer,\n  ytm-rich-item-renderer:has(ad-slot-renderer), ytm-paid-content-overlay-renderer, ytm-mealbar-promo-renderer,\n  .ytp-ad-overlay-container, .ytp-ad-image-overlay, .ytp-featured-product,\n  ytd-ad-slot-renderer, ytd-in-feed-ad-layout-renderer, ytd-promoted-sparkles-web-renderer,\n  ytd-promoted-video-renderer, ytd-display-ad-renderer, ytd-companion-slot-renderer,\n  ytd-action-companion-ad-renderer, ytd-player-legacy-desktop-watch-ads-renderer,\n  ytd-rich-item-renderer:has(ytd-ad-slot-renderer), ytd-banner-promo-renderer, ytd-statement-banner-renderer,\n  ytd-merch-shelf-renderer, ytd-engagement-panel-section-list-renderer[target-id=\"engagement-panel-ads\"],\n  #player-ads, #masthead-ad { display: none !important; }\n\n\n  .ytc-native-on .html5-video-player .html5-video-container { z-index: 40 !important; }\n  .ytc-native-on .html5-video-player .caption-window,\n  .ytc-native-on .html5-video-player .ytp-caption-window-container { z-index: 45 !important; pointer-events: none !important; }\n  .ytc-native-on #player-control-container, .ytc-native-on ytm-custom-control, .ytc-native-on #player-control-overlay,\n  .ytc-native-on .player-controls-background, .ytc-native-on .ytp-unmute,\n  .ytc-native-on .ytp-chrome-bottom, .ytc-native-on .ytp-chrome-top, .ytc-native-on .ytp-gradient-bottom,\n  .ytc-native-on .ytp-gradient-top, .ytc-native-on .ytp-large-play-button, .ytc-native-on .ytp-pause-overlay,\n  .ytc-native-on .ytp-ce-element, .ytc-native-on .ytp-cards-teaser { display: none !important; }\n  /* Anything else YouTube layers over the video stops catching taps (SponsorBlock's notices excepted). */\n  .ytc-native-on #player-container-id > :not(:has(video)):not(:is(.sponsorSkipNoticeParent)) { pointer-events: none !important; }\n\n\n  /* \u2500\u2500 Design tokens \u2500\u2500\n     Menu values follow Pablo Cingolani's iOS menu rebuild (cingopablo.com/experiments/ios-menu).\n     Springs are sampled from a damped spring (bounce 0.15 and 0) as CSS linear() curves. */\n  :root {\n    --sbg-font: -apple-system, system-ui, \"SF Pro Text\", \"Helvetica Neue\", sans-serif;\n    --sbg-spring: linear(0, 0.1098, 0.3223, 0.5351, 0.7074, 0.831, 0.9119, 0.9606, 0.9873, 1.0002, 1.0053, 1.0063, 1.0055, 1.0041, 1.0028, 1.0017, 1.001, 1.0005, 1.0002, 1);\n    --sbg-smooth: linear(0, 0.2361, 0.5509, 0.7638, 0.8832, 0.9445, 0.9743, 0.9884, 0.9948, 0.9977, 0.999, 1);\n    --sbg-spring-time: 0.5s;\n    --sbg-blur: blur(30px) saturate(200%) brightness(1.08);\n\n    /* Glass over video (always dark, like the system player's own controls) */\n    --sbg-radius: 24px;\n    --sbg-fill: oklch(0.3 0 0 / 0.32);\n    --sbg-rim: oklch(1 0 0 / 0.12);\n    --sbg-specular: inset 0 1px 0 oklch(1 0 0 / 0.22), inset 0 -1px 0 oklch(1 0 0 / 0.05);\n    --sbg-shadow: 0 10px 32px oklch(0 0 0 / 0.45);\n    --sbg-text: oklch(0.98 0 0);\n    --sbg-text-2: oklch(0.98 0 0 / 0.62);\n    --sbg-control: oklch(1 0 0 / 0.14);\n    --sbg-control-press: oklch(1 0 0 / 0.26);\n    --sbg-sep: oklch(1 0 0 / 0.1);\n    --sbg-tint: #0a84ff;\n    --sbg-accent: #ff453a;\n\n    /* Menus and popovers (follow light/dark) */\n    --sbg-menu-radius: 20px;\n    --sbg-menu-fill: oklch(0.98 0 0 / 0.55);\n    --sbg-menu-rim: oklch(1 0 0 / 0.4);\n    --sbg-menu-shadow: 0 10px 32px oklch(0 0 0 / 0.16);\n    --sbg-menu-text: oklch(0.15 0 0);\n    --sbg-menu-text-2: oklch(0.45 0 0);\n    --sbg-menu-press: oklch(0 0 0 / 0.06);\n    --sbg-menu-sep: oklch(0 0 0 / 0.08);\n  }\n  @media (prefers-color-scheme: dark) {\n    :root {\n      --sbg-menu-fill: oklch(0.3 0 0 / 0.42);\n      --sbg-menu-rim: oklch(1 0 0 / 0.1);\n      --sbg-menu-shadow: 0 10px 32px oklch(0 0 0 / 0.5);\n      --sbg-menu-text: oklch(0.98 0 0);\n      --sbg-menu-text-2: oklch(0.7 0 0);\n      --sbg-menu-press: oklch(1 0 0 / 0.08);\n      --sbg-menu-sep: oklch(1 0 0 / 0.08);\n    }\n  }\n  html[dark] {\n    --sbg-menu-fill: oklch(0.3 0 0 / 0.42);\n    --sbg-menu-rim: oklch(1 0 0 / 0.1);\n    --sbg-menu-shadow: 0 10px 32px oklch(0 0 0 / 0.5);\n    --sbg-menu-text: oklch(0.98 0 0);\n    --sbg-menu-text-2: oklch(0.7 0 0);\n    --sbg-menu-press: oklch(1 0 0 / 0.08);\n    --sbg-menu-sep: oklch(1 0 0 / 0.08);\n  }\n\n  /* \u2500\u2500 Motion \u2500\u2500 */\n  @keyframes sbg-materialize {          /* notices: rise, grow and sharpen into place */\n    from { opacity: 0; transform: translateY(12px) scale(0.9); }\n  }\n  @keyframes sbg-menu-open {            /* menus: grow out of where they were opened */\n    from { opacity: 0; transform: scale(0.6); }\n  }\n  @keyframes sbg-item-in {              /* menu rows: settle in just after the card */\n    from { opacity: 0; transform: translateY(-6px); }\n  }\n  @keyframes sbg-pop {                  /* popovers and the player Skip button */\n    from { opacity: 0; transform: scale(0.85); }\n  }\n\n  /* \u2500\u2500 Skip / upcoming / submission notices \u2500\u2500 */\n  html :is(.sponsorSkipNoticeParent) {\n    padding: 0 !important;\n    border-spacing: 0 !important;\n  }\n  html :is(.sponsorSkipObject), html :is(.sponsorSkipNoticeParent) {\n    font-family: var(--sbg-font) !important;\n    -webkit-font-smoothing: antialiased;\n  }\n  html :is(.sponsorSkipNoticeTableContainer) {\n    background: var(--sbg-fill) !important;\n    -webkit-backdrop-filter: var(--sbg-blur);\n    backdrop-filter: var(--sbg-blur);\n    border-radius: var(--sbg-radius) !important;\n    box-shadow: inset 0 0 0 1px var(--sbg-rim), var(--sbg-specular), var(--sbg-shadow) !important;\n    color: var(--sbg-text) !important;\n    transform-origin: bottom right;\n    transition: opacity 0.3s ease, transform var(--sbg-spring-time) var(--sbg-spring);\n  }\n  html :is(.sponsorSkipNoticeFadeIn) {\n    animation: sbg-materialize var(--sbg-spring-time) var(--sbg-spring) backwards !important;\n  }\n  html :is(.sponsorSkipNoticeFadeOut) {\n    /* Keeps SponsorBlock's slow fade (so there's time to tap Unskip), with a gentle shrink */\n    transition: opacity 3s cubic-bezier(0.55, 0.055, 0.675, 0.19), transform 3s cubic-bezier(0.55, 0.055, 0.675, 0.19) !important;\n    transform: scale(0.96);\n  }\n  html :is(table.sponsorSkipNotice) {\n    border-spacing: 10px 9px !important;\n    padding: 0 4px !important;\n  }\n  html :is(.sponsorSkipMessage) {\n    font: 600 15px/1.25 var(--sbg-font) !important;\n    letter-spacing: -0.2px;\n    color: var(--sbg-text) !important;\n  }\n  html :is(.sponsorSkipLogo) {\n    height: 20px !important;\n    filter: drop-shadow(0 1px 2px oklch(0 0 0 / 0.3));\n  }\n  html :is(.sponsorTimesInfoMessage, .sponsorSkipInfo, #sponsorTimesThanksForVotingText, #sponsorTimesThanksForVotingInfoText) {\n    font: 400 13px/1.35 var(--sbg-font) !important;\n    color: var(--sbg-text-2) !important;\n  }\n  html :is(.sponsorBlockSpacer) {\n    background: var(--sbg-sep) !important;\n    border: 0 !important;\n  }\n  html :is(.sponsorSkipNoticeUnskipSection) {\n    border-left: 0 !important;\n  }\n\n  /* Glass pill buttons (Unskip, Report, Hide, etc.) */\n  html :is(.sponsorSkipNoticeButton):not(:is(.sponsorSkipNoticeCloseButton)) {\n    -webkit-appearance: none; appearance: none;\n    display: inline-flex !important; align-items: center; justify-content: center;\n    min-height: 32px; padding: 0 14px !important; margin: 0 6px 0 0 !important;\n    border: 0 !important; border-radius: 999px !important;\n    background: var(--sbg-control) !important;\n    box-shadow: inset 0 1px 0 oklch(1 0 0 / 0.14);\n    color: var(--sbg-text) !important;\n    font: 500 15px/1 var(--sbg-font) !important;\n    letter-spacing: -0.2px;\n    -webkit-tap-highlight-color: transparent;\n    transition: transform var(--sbg-spring-time) var(--sbg-spring), background-color 0.2s ease;\n  }\n  html :is(.sponsorSkipNoticeCloseButton) {\n    box-sizing: content-box !important;\n    width: 10px !important; height: 10px !important;\n    padding: 9px !important; margin-left: 6px !important;\n    border-radius: 50% !important;\n    background: var(--sbg-control) !important;\n    -webkit-tap-highlight-color: transparent;\n    transition: transform var(--sbg-spring-time) var(--sbg-spring), background-color 0.2s ease;\n  }\n  html :is(table.sponsorSkipNotice) :is(.voteButton) {\n    box-sizing: content-box !important;\n    width: 18px !important; height: 18px !important;\n    padding: 7px !important; margin-right: 6px !important;\n    border-radius: 50% !important;\n    background: var(--sbg-control) !important;\n    -webkit-tap-highlight-color: transparent;\n    transition: transform var(--sbg-spring-time) var(--sbg-spring), background-color 0.2s ease;\n  }\n  html :is(table.sponsorSkipNotice) :is(.voteButton) svg { display: block; width: 18px !important; height: 18px !important; }\n  html :is(.sponsorSkipNoticeButton):active, html :is(.sponsorSkipNoticeCloseButton):active, html :is(table.sponsorSkipNotice) :is(.voteButton):active {\n    transform: scale(0.92);\n    background: var(--sbg-control-press) !important;\n    transition-duration: 0.12s;\n  }\n  html :is(.sponsorSkipNoticeTimeLeft) {\n    border: 0 !important; border-radius: 999px !important;\n    background: var(--sbg-control) !important;\n    padding: 5px 11px !important;\n    color: var(--sbg-text-2) !important;\n    font: 500 13px/1 var(--sbg-font) !important;\n    font-variant-numeric: tabular-nums;\n  }\n\n  /* Prominent buttons (Submit and similar) */\n  html :is(.submitButton, .sponsorSkipButton, .sponsorSkipDontShowButton) {\n    border: 0 !important; border-radius: 999px !important;\n    background: var(--sbg-accent) !important;\n    box-shadow: inset 0 1px 0 oklch(1 0 0 / 0.3), 0 4px 14px oklch(0.6 0.22 25 / 0.35) !important;\n    color: #fff !important; text-shadow: none !important;\n    font: 600 15px/1 var(--sbg-font) !important;\n    padding: 9px 18px !important;\n    transition: transform var(--sbg-spring-time) var(--sbg-spring), filter 0.2s ease;\n  }\n  html :is(.submitButton, .sponsorSkipButton, .sponsorSkipDontShowButton):active { transform: scale(0.94); filter: brightness(0.9); top: 0 !important; }\n\n  /* Submission editor fields */\n  html :is(.sponsorTimeEditInput) {\n    border: 0 !important; border-radius: 10px !important;\n    background: var(--sbg-control) !important;\n    color: var(--sbg-text) !important;\n    padding: 7px 10px !important;\n    font: 400 15px/1.2 var(--sbg-font) !important;\n    font-variant-numeric: tabular-nums;\n    outline: none;\n  }\n  html :is(.sponsorTimeEditInput):focus { box-shadow: 0 0 0 2px var(--sbg-tint) !important; }\n  html :is(.sponsorTimeEditSelector) {\n    -webkit-appearance: none; appearance: none;\n    border: 0 !important; border-radius: 999px !important;\n    background: var(--sbg-control) url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Cpath d='M7 10l5 5 5-5' fill='none' stroke='white' stroke-opacity='.7' stroke-width='2.5' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E\") no-repeat right 10px center / 14px !important;\n    color: var(--sbg-text) !important;\n    padding: 7px 32px 7px 14px !important;\n    font: 500 15px/1.2 var(--sbg-font) !important;\n  }\n  html :is(.sponsorTimeEditButton, .sponsorNowButton) {\n    text-decoration: none !important;\n    color: var(--sbg-tint) !important;\n    font-family: var(--sbg-font) !important; font-weight: 500 !important;\n  }\n\n  /* \u2500\u2500 Menus (category chooser etc.): iOS 26 menu \u2500\u2500 */\n  html :is(.sbSelector) {\n    z-index: 2000 !important;\n  }\n  html :is(.sbSelectorBackground) {\n    box-sizing: border-box;\n    width: 250px !important; max-width: calc(100vw - 24px);\n    padding: 12px !important;\n    border-radius: var(--sbg-menu-radius) !important;\n    background: var(--sbg-menu-fill) !important;\n    -webkit-backdrop-filter: var(--sbg-blur);\n    backdrop-filter: var(--sbg-blur);\n    box-shadow: inset 0 0 0 1px var(--sbg-menu-rim), var(--sbg-menu-shadow) !important;\n    text-align: left !important;\n    transform-origin: top center;\n    animation: sbg-menu-open 0.45s var(--sbg-spring) backwards;\n  }\n  html :is(.sbSelectorOption) {\n    display: flex !important; align-items: center; gap: 12px;\n    height: 44px; padding: 0 16px !important; margin: 0 !important;\n    border-radius: 999px !important;\n    background: transparent !important;\n    color: var(--sbg-menu-text) !important;\n    font: 400 15px/1 var(--sbg-font) !important;\n    text-align: left !important;\n    -webkit-tap-highlight-color: transparent;\n    animation: sbg-item-in 0.35s var(--sbg-smooth) 0.06s backwards;\n    transition: background-color 0.15s ease;\n  }\n  html :is(.sbSelectorOption) + :is(.sbSelectorOption) { margin-top: 0 !important; }\n  html :is(.sbSelectorOption):active { background: var(--sbg-menu-press) !important; }\n  @media (hover: none) {\n    html :is(.sbSelectorOption):hover:not(:active) { background: transparent !important; }\n  }\n\n  /* \u2500\u2500 In-player Skip button (shows with YouTube's controls) \u2500\u2500 */\n  html :is(.skipButtonControlBarContainer.mobile) {\n    height: 34px !important; padding: 0 14px 0 10px !important;\n    border-radius: 999px !important;\n    opacity: 1 !important;\n    background: var(--sbg-fill) !important;\n    -webkit-backdrop-filter: var(--sbg-blur);\n    backdrop-filter: var(--sbg-blur);\n    box-shadow: inset 0 0 0 1px var(--sbg-rim), var(--sbg-specular), 0 4px 16px oklch(0 0 0 / 0.3) !important;\n    color: var(--sbg-text) !important;\n    font: 600 14px/1 var(--sbg-font) !important;\n    -webkit-tap-highlight-color: transparent;\n    animation: sbg-pop 0.45s var(--sbg-spring) backwards;\n    transition: transform var(--sbg-spring-time) var(--sbg-spring);\n  }\n  html :is(.skipButtonControlBarContainer.mobile).textDisabled { width: 34px; padding: 0 !important; justify-content: center; }\n  html :is(.skipButtonControlBarContainer.mobile):active { transform: scale(0.92); transition-duration: 0.12s; }\n  html :is(.skipButtonControlBarContainer.mobile) :is(#sbSkipIconControlBarImage) { width: 18px !important; height: 18px !important; }\n\n  /* \u2500\u2500 Category pill under the title \u2500\u2500 */\n  html :is(.sponsorBlockCategoryPill) {\n    border-radius: 999px !important;\n    padding: 3px 11px !important;\n    font-family: var(--sbg-font) !important; font-weight: 600 !important;\n    background-image: linear-gradient(180deg, oklch(1 0 0 / 0.24), oklch(1 0 0 / 0) 65%) !important;\n    box-shadow: inset 0 1px 0 oklch(1 0 0 / 0.35), inset 0 0 0 1px oklch(1 0 0 / 0.16), 0 2px 10px oklch(0 0 0 / 0.12) !important;\n    -webkit-tap-highlight-color: transparent;\n    transition: transform var(--sbg-spring-time) var(--sbg-spring);\n  }\n  html :is(.sponsorBlockCategoryPill):active { transform: scale(0.95); transition-duration: 0.12s; }\n\n  /* \u2500\u2500 Tooltips / popovers \u2500\u2500 */\n  html :is(.sponsorBlockTooltip) {\n    border-radius: 18px !important;\n    padding: 12px 14px !important;\n    background: var(--sbg-menu-fill) !important;\n    -webkit-backdrop-filter: var(--sbg-blur);\n    backdrop-filter: var(--sbg-blur);\n    box-shadow: inset 0 0 0 1px var(--sbg-menu-rim), var(--sbg-menu-shadow) !important;\n    color: var(--sbg-menu-text) !important;\n    font: 400 13px/1.4 var(--sbg-font) !important;\n    animation: sbg-pop 0.45s var(--sbg-spring) backwards;\n  }\n  html :is(.sponsorBlockTooltip) a { color: var(--sbg-tint) !important; }\n  html :is(.sponsorBlockTooltip)::after { display: none !important; }\n\n  /* \u2500\u2500 Segment bar \u2500\u2500 */\n  html :is(#previewbar .previewbar) { border-radius: 999px; }\n\n  @media (prefers-reduced-motion: reduce) {\n    html :is(.sponsorSkipNoticeFadeIn), html :is(.sbSelectorBackground), html :is(.sbSelectorOption),\n    html :is(.skipButtonControlBarContainer.mobile), html :is(.sponsorBlockTooltip) { animation-name: none !important; }\n  }\n\n\n/* \u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\n   wBlock Tube Cleaner: SB / quality / LIVE buttons, quality menu, SponsorBlock panel, skip notice\n   Class names (if Tube Cleaner renames one, Find & Replace it):\n     .wblock-tc-toolbar  .wblock-tc-toolbar-hidden  .wblock-tc-quality-button  .wblock-tc-sponsor-button\n     .wblock-tc-live-button  .wblock-tc-quality-menu  .wblock-tc-sponsor-menu  .wblock-tc-sponsor-close\n     .wblock-tc-sponsor-notice\n   Tube Cleaner styles these inline, so everything here needs !important.\n   \u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550 */\n:root {\n  /* Where the button row sits: centred on the video, level with Safari's top row of controls */\n  --ytc-bar-top: -1px;\n  --ytc-bar-height: 32px;\n  --tc-menu-control: rgba(120, 120, 128, 0.16);\n  --tc-switch-off: rgba(120, 120, 128, 0.16);\n  --tc-switch-on: #34c759;\n  --tc-tint: #007aff;\n}\n@media (prefers-color-scheme: dark) {\n  :root {\n    --tc-menu-control: rgba(120, 120, 128, 0.32);\n    --tc-switch-off: rgba(120, 120, 128, 0.32);\n    --tc-switch-on: #30d158;\n    --tc-tint: #0a84ff;\n  }\n}\n\n/* \u2500\u2500 Buttons on the video: plain glyphs like Safari's own controls \u2500\u2500 */\n:root:root .wblock-tc-toolbar {\n  top: var(--ytc-bar-top) !important; bottom: auto !important;\n  left: 0 !important; right: 0 !important;\n  flex-direction: row !important; align-items: center !important; justify-content: center !important; gap: 2px !important;\n  /* Visibility follows Safari's controls (the script sets .ytc-ui-on): fade out 0.25 s, in 0.1 s */\n  opacity: 0 !important;\n  transition: opacity 0.25s linear !important;\n}\n:root:root.ytc-ui-on .wblock-tc-toolbar { opacity: 1 !important; transition-duration: 0.1s !important; }\n:root:root:not(.ytc-ui-on) .wblock-tc-toolbar,\n:root:root:not(.ytc-ui-on) .wblock-tc-toolbar * { pointer-events: none !important; }\n:root:root.ytc-ui-on .wblock-tc-toolbar button { pointer-events: auto !important; }\n:root:root .wblock-tc-toolbar > div { gap: 2px !important; }\n:root:root :is(.wblock-tc-quality-button, .wblock-tc-sponsor-button, .wblock-tc-live-button, .wblock-tc-audio-button, .wblock-tc-theater-button) {\n  box-sizing: border-box !important;\n  height: var(--ytc-bar-height) !important; min-height: 0 !important; min-width: var(--ytc-bar-height) !important;\n  padding: 0 10px !important;\n  border: 0 !important; border-radius: 999px !important;\n  background: transparent !important;\n  box-shadow: none !important;\n  font: 600 15px/1 var(--sbg-font) !important; letter-spacing: -0.2px !important;\n  text-shadow: 0 0 8px oklch(0 0 0 / 0.35), 0 1px 2px oklch(0 0 0 / 0.25);\n  -webkit-font-smoothing: antialiased;\n  -webkit-tap-highlight-color: transparent;\n  transition: transform var(--sbg-spring-time) var(--sbg-spring), background-color 0.25s ease !important;\n}\n:root:root .wblock-tc-quality-button { color: #fff !important; }\n:root:root .wblock-tc-live-button { font-size: 13px !important; letter-spacing: 0.2px !important; }\n/* Pressed: a soft highlight the same capsule shape as the button */\n:root:root :is(.wblock-tc-quality-button, .wblock-tc-sponsor-button, .wblock-tc-live-button, .wblock-tc-audio-button, .wblock-tc-theater-button):active {\n  transform: scale(0.9);\n  background: oklch(1 0 0 / 0.2) !important;\n  transition-duration: 0.12s !important;\n}\n:root:root :is(.wblock-tc-quality-button, .wblock-tc-sponsor-button)[aria-expanded=\"true\"] { background: oklch(1 0 0 / 0.16) !important; }\n\n/* \u2500\u2500 Motion shared by both menus \u2500\u2500 */\n@keyframes tc-menu-open { from { opacity: 0; transform: scale(0.8); } }\n@keyframes tc-menu-close { to { opacity: 0; transform: scale(0.88); } }\n/* Both menus sit centred on screen, on iPhone and Mac alike */\n:root:root :is(.wblock-tc-quality-menu, .wblock-tc-sponsor-menu) {\n  position: fixed !important;\n  top: 50% !important; left: 50% !important; right: auto !important; bottom: auto !important;\n  margin: 0 !important;\n  translate: -50% -50%;\n  z-index: 2147483647 !important;\n  transform-origin: center center !important;\n  overflow-y: auto !important; overscroll-behavior: contain;\n  -webkit-tap-highlight-color: transparent;\n}\n:root:root :is(.wblock-tc-quality-menu, .wblock-tc-sponsor-menu) * { -webkit-tap-highlight-color: transparent; }\n/* Invisible layer behind an open menu: a tap anywhere outside closes it and presses nothing else */\n.ytc-scrim {\n  position: fixed; inset: 0; z-index: 2147483646;\n  background: transparent; touch-action: none;\n  -webkit-tap-highlight-color: transparent;\n}\n/* Copy left behind when Tube Cleaner closes a menu, so it can animate out (added by the script) */\n:root:root :is(.wblock-tc-quality-menu, .wblock-tc-sponsor-menu).ytc-ghost {\n  pointer-events: none !important;\n  animation: tc-menu-close 0.26s cubic-bezier(0.32, 0, 0.67, 0) forwards !important;\n}\n:root:root .ytc-ghost * { animation: none !important; }\n\n/* \u2500\u2500 Quality menu: iOS 26 menu \u2500\u2500 */\n:root:root .wblock-tc-quality-menu {\n  box-sizing: border-box !important;\n  min-width: 200px !important;\n  max-height: min(70vh, 520px) !important;\n  padding: 10px !important;\n  border: 0 !important;\n  border-radius: var(--sbg-menu-radius) !important;\n  background: var(--sbg-menu-fill) !important;\n  -webkit-backdrop-filter: var(--sbg-blur) !important; backdrop-filter: var(--sbg-blur) !important;\n  box-shadow: inset 0 0 0 1px var(--sbg-menu-rim), var(--sbg-menu-shadow) !important;\n  color-scheme: light dark !important;\n  font: 400 15px/1.3 var(--sbg-font) !important; font: -apple-system-subheadline !important;\n  scrollbar-width: none;\n  animation: tc-menu-open 0.45s var(--sbg-spring) backwards;\n}\n:root:root .wblock-tc-quality-menu::-webkit-scrollbar { display: none; }\n:root:root .wblock-tc-quality-menu button {\n  display: flex !important; align-items: center !important; gap: 10px !important;\n  box-sizing: border-box !important;\n  width: 100% !important; height: 40px !important;\n  padding: 0 16px 0 12px !important;\n  border-radius: 999px !important;\n  background: transparent !important;\n  color: var(--sbg-menu-text) !important;\n  font: 400 15px/1.3 var(--sbg-font) !important; font: -apple-system-subheadline !important;\n  -webkit-tap-highlight-color: transparent;\n  animation: sbg-item-in 0.35s var(--sbg-smooth) 0.06s backwards;\n  transition: background-color 0.15s ease !important;\n}\n/* Leading checkmark on the selected row (Tube Cleaner marks it by colouring the text #4fc3f7) */\n:root:root .wblock-tc-quality-menu button::before {\n  content: \"\"; flex: 0 0 15px; height: 15px;\n  background: currentColor;\n  -webkit-mask: url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Cpath d='M5 12.5l4.5 4.5L19 7.5' fill='none' stroke='black' stroke-width='2.8' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E\") center / contain no-repeat;\n          mask: url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Cpath d='M5 12.5l4.5 4.5L19 7.5' fill='none' stroke='black' stroke-width='2.8' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E\") center / contain no-repeat;\n  visibility: hidden;\n}\n:root:root .wblock-tc-quality-menu button:is([style*=\"79, 195, 247\"], [style*=\"4fc3f7\"])::before { visibility: visible; }\n:root:root .wblock-tc-quality-menu button:is([style*=\"79, 195, 247\"], [style*=\"4fc3f7\"]) { font-weight: 600 !important; }\n:root:root .wblock-tc-quality-menu button:hover { background: transparent !important; }\n:root:root .wblock-tc-quality-menu button:active { background: var(--sbg-menu-press) !important; }\n@media (hover: hover) and (pointer: fine) {\n  :root:root .wblock-tc-quality-menu button:hover { background: var(--sbg-menu-press) !important; }\n}\n\n/* \u2500\u2500 SponsorBlock settings panel: iOS glass popover \u2500\u2500 */\n:root:root .wblock-tc-sponsor-menu {\n  padding: 12px 16px !important;\n  border: 0 !important;\n  border-radius: 26px !important;\n  background: var(--sbg-menu-fill) !important;\n  -webkit-backdrop-filter: var(--sbg-blur) !important; backdrop-filter: var(--sbg-blur) !important;\n  box-shadow: inset 0 0 0 1px var(--sbg-menu-rim), var(--sbg-menu-shadow) !important;\n  color: var(--sbg-menu-text) !important;\n  color-scheme: light dark;\n  font: 400 15px/1.3 var(--sbg-font) !important; font: -apple-system-subheadline !important;\n  width: min(340px, calc(100vw - 32px)) !important;\n  max-height: min(80vh, 640px) !important;\n  scrollbar-width: none;\n  animation: tc-menu-open 0.45s var(--sbg-spring) backwards;\n}\n:root:root .wblock-tc-sponsor-menu::-webkit-scrollbar { display: none; }\n/* Title row */\n:root:root .wblock-tc-sponsor-menu > div:first-child {\n  position: static !important;\n  min-height: 32px;\n  margin: 0 -4px 6px 0 !important;\n  padding: 0 !important;\n  background: transparent !important;\n  font: 600 17px/1.25 var(--sbg-font) !important; font: -apple-system-headline !important;\n}\n:root:root .wblock-tc-sponsor-close {\n  display: flex !important; align-items: center !important; justify-content: center !important;\n  flex: 0 0 30px !important; width: 30px !important; height: 30px !important;\n  padding: 0 !important;\n  border-radius: 50% !important;\n  background: var(--tc-menu-control) !important;\n  color: var(--sbg-menu-text-2) !important;\n  font-size: 0 !important; line-height: 0 !important;\n  -webkit-tap-highlight-color: transparent;\n  transition: transform var(--sbg-spring-time) var(--sbg-spring) !important;\n}\n/* Drawn X, so it sits exactly in the centre (the text \"\u00d7\" doesn't) */\n:root:root .wblock-tc-sponsor-close::before {\n  content: \"\"; width: 11px; height: 11px;\n  background: currentColor;\n  -webkit-mask: url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 12 12'%3E%3Cpath d='M1.5 1.5l9 9M10.5 1.5l-9 9' stroke='black' stroke-width='2' stroke-linecap='round'/%3E%3C/svg%3E\") center / contain no-repeat;\n          mask: url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 12 12'%3E%3Cpath d='M1.5 1.5l9 9M10.5 1.5l-9 9' stroke='black' stroke-width='2' stroke-linecap='round'/%3E%3C/svg%3E\") center / contain no-repeat;\n}\n:root:root .wblock-tc-sponsor-close:active { transform: scale(0.88); }\n/* Rows */\n:root:root .wblock-tc-sponsor-menu label { min-height: 38px; padding: 3px 0 !important; }\n:root:root .wblock-tc-sponsor-menu label > span[style*=\"width: 9px\"] { width: 9px !important; height: 9px !important; border-radius: 50% !important; }\n:root:root .wblock-tc-sponsor-menu div[style*=\"height: 1px\"] { background: var(--sbg-menu-sep) !important; margin: 6px 0 !important; }\n:root:root .wblock-tc-sponsor-menu div[style*=\"border-top\"] { border-top-color: var(--sbg-menu-sep) !important; font: 400 13px/1.3 var(--sbg-font) !important; font: -apple-system-footnote !important; }\n:root:root .wblock-tc-sponsor-menu a { color: var(--tc-tint) !important; }\n:root:root .wblock-tc-sponsor-menu button:not(.wblock-tc-sponsor-close) { color: var(--sbg-menu-text-2) !important; font: 400 13px/1.3 var(--sbg-font) !important; font: -apple-system-footnote !important; }\n\n/* Checkboxes become iOS 26 switches: 63\u00d728 track, capsule thumb that swells into a glass lens\n   while pressed, then springs across. The box is larger than the track so the lens has room. */\n:root:root .wblock-tc-sponsor-menu input[type=\"checkbox\"] {\n  -webkit-appearance: none !important; appearance: none !important;\n  order: 2; margin: 0 -4px 0 auto !important; flex: 0 0 auto;\n  box-sizing: border-box !important;\n  width: 71px !important; height: 38px !important;\n  padding: 5px 4px !important;\n  border: 0 !important; border-radius: 999px !important;\n  background-color: var(--tc-switch-off) !important;\n  background-image:\n    url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 37 24'%3E%3Crect x='0.5' y='0.5' width='36' height='23' rx='11.5' fill='white'/%3E%3C/svg%3E\"),\n    linear-gradient(transparent, transparent) !important;\n  background-repeat: no-repeat !important;\n  background-origin: border-box, content-box !important;\n  background-clip: border-box, content-box !important;\n  background-size: 37px 24px, auto !important;\n  background-position: 6px 7px, 0 0 !important;\n  box-shadow: none !important;\n  filter: drop-shadow(0 1px 2px oklch(0 0 0 / 0.12));\n  transition:\n    background-color 0.3s ease,\n    background-position 0.5s var(--sbg-spring),\n    background-size 0.5s var(--sbg-spring) !important;\n  -webkit-tap-highlight-color: transparent;\n}\n:root:root .wblock-tc-sponsor-menu input[type=\"checkbox\"]:checked {\n  background-color: var(--tc-switch-on) !important;\n  background-position: 28px 7px, 0 0 !important;\n}\n/* Pressed: the thumb swells into a clear glass lens */\n:root:root .wblock-tc-sponsor-menu input[type=\"checkbox\"]:active {\n  background-image:\n    url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 47 34'%3E%3Cdefs%3E%3ClinearGradient id='g' x1='0' y1='0' x2='0' y2='1'%3E%3Cstop offset='0' stop-color='white' stop-opacity='.55'/%3E%3Cstop offset='1' stop-color='white' stop-opacity='.2'/%3E%3C/linearGradient%3E%3C/defs%3E%3Crect x='0.75' y='0.75' width='45.5' height='32.5' rx='16.25' fill='url(%23g)' stroke='white' stroke-opacity='.85' stroke-width='1.5'/%3E%3C/svg%3E\"),\n    linear-gradient(transparent, transparent) !important;\n  background-size: 47px 34px, auto !important;\n  background-position: 1px 2px, 0 0 !important;\n  transition-duration: 0.2s, 0.35s, 0.35s !important;\n}\n:root:root .wblock-tc-sponsor-menu input[type=\"checkbox\"]:checked:active { background-position: 23px 2px, 0 0 !important; }\n:root:root .wblock-tc-sponsor-menu label:has(> input[type=\"checkbox\"]) { justify-content: space-between !important; }\n\n/* Selects look like iOS pop-up buttons: value and chevrons, a capsule highlight only while pressed.\n   Tapping still opens Safari's own picker. */\n:root:root .wblock-tc-sponsor-menu select {\n  -webkit-appearance: none !important; appearance: none !important;\n  max-width: 160px !important;\n  border: 0 !important; border-radius: 999px !important;\n  padding: 6px 26px 6px 10px !important;\n  background: transparent url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Cpath d='M8 9.5l4-4 4 4M8 14.5l4 4 4-4' fill='none' stroke='%238e8e93' stroke-width='2.4' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E\") no-repeat right 6px center / 13px !important;\n  color: var(--sbg-menu-text-2) !important;\n  font: 400 15px/1.3 var(--sbg-font) !important; font: -apple-system-subheadline !important;\n  text-align: right; text-align-last: right;\n  text-overflow: ellipsis;\n  outline: none !important;\n  -webkit-tap-highlight-color: transparent !important;\n  transition: background-color 0.2s ease, transform var(--sbg-spring-time) var(--sbg-spring) !important;\n}\n:root:root .wblock-tc-sponsor-menu select:active {\n  background-color: var(--tc-menu-control) !important;\n  transform: scale(0.96);\n  transition-duration: 0.1s, 0.12s !important;\n}\n:root:root .wblock-tc-sponsor-menu select:disabled { opacity: 0.45; }\n\n/* \u2500\u2500 Skip notice on the video: centred just under the button row \u2500\u2500 */\n:root:root .wblock-tc-sponsor-notice {\n  top: calc(var(--ytc-bar-top) + var(--ytc-bar-height) + 6px) !important;\n  left: 50% !important; right: auto !important;\n  translate: -50% 0;\n  white-space: nowrap;\n  gap: 12px !important;\n  padding: 4px 4px 4px 14px !important;\n  border-radius: 999px !important;\n  background: var(--sbg-fill) !important;\n  -webkit-backdrop-filter: var(--sbg-blur) !important; backdrop-filter: var(--sbg-blur) !important;\n  box-shadow: inset 0 0 0 1px var(--sbg-rim), var(--sbg-specular), 0 6px 20px oklch(0 0 0 / 0.2) !important;\n  font: 600 14px/1.2 var(--sbg-font) !important; letter-spacing: -0.15px;\n  transform-origin: top center;\n  animation: sbg-materialize var(--sbg-spring-time) var(--sbg-spring) backwards;\n  transition: opacity 0.3s ease, transform 0.3s ease !important;\n}\n:root:root .wblock-tc-sponsor-notice[style*=\"opacity: 0\"] { transform: scale(0.94); }\n:root:root .wblock-tc-sponsor-notice button {\n  height: 30px; padding: 0 13px !important;\n  border-radius: 999px !important;\n  background: var(--sbg-control) !important;\n  color: #fff !important;\n  font: 600 14px/1 var(--sbg-font) !important;\n  -webkit-tap-highlight-color: transparent;\n  transition: transform var(--sbg-spring-time) var(--sbg-spring), background-color 0.2s ease !important;\n}\n:root:root .wblock-tc-sponsor-notice button:active { transform: scale(0.92); background: var(--sbg-control-press) !important; }\n\n@media (prefers-reduced-motion: reduce) {\n  :root:root :is(.wblock-tc-quality-menu, .wblock-tc-quality-menu button, .wblock-tc-sponsor-menu, .wblock-tc-sponsor-notice, .ytc-ghost) { animation: none !important; }\n}\n\n\n\n\n/* Status toast from YouTube-Clean.user.js (shown once per tab, confirms styles are loading) */\n.ytc-toast {\n  position: fixed; left: 50%; bottom: calc(env(safe-area-inset-bottom, 0px) + 28px); z-index: 2147483647;\n  padding: 10px 18px; border-radius: 22px; pointer-events: none; white-space: nowrap;\n  background: var(--sbg-fill, rgba(30,30,30,.6));\n  -webkit-backdrop-filter: var(--sbg-blur); backdrop-filter: var(--sbg-blur);\n  box-shadow: inset 0 0 0 1px var(--sbg-rim), var(--sbg-specular), var(--sbg-shadow);\n  color: #fff; font: 600 14px/1.2 var(--sbg-font);\n  transform: translateX(-50%); opacity: 0;\n  animation: ytc-toast 2.6s var(--sbg-smooth) both;\n}\n@keyframes ytc-toast {\n  0% { opacity: 0; transform: translate(-50%, 14px) scale(0.9); }\n  15%, 80% { opacity: 1; transform: translate(-50%, 0) scale(1); }\n  100% { opacity: 0; transform: translate(-50%, 0) scale(0.96); }\n}";
  const HIDE_SHORTS_CSS = "ytm-reel-shelf-renderer, ytm-shorts-lockup-view-model, grid-shelf-view-model:has(ytm-shorts-lockup-view-model),\nytm-pivot-bar-item-renderer:has(.pivot-shorts), ytd-reel-shelf-renderer, ytd-rich-shelf-renderer[is-shorts],\nytd-rich-section-renderer:has(ytd-rich-shelf-renderer[is-shorts]) { display: none !important; }";
  function injectStyles() {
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


  // ─── Tube Cleaner's menus: centred, tap-outside-to-close, animated exit ─
  // Tube Cleaner opens its menus next to the button and hides them instantly. This moves an
  // open menu to <body> (the stylesheet centres it on screen), puts an invisible layer behind
  // it that closes it on any tap outside (and swallows that tap, so nothing underneath gets
  // pressed), and leaves a copy behind on close so it can animate out.
  const MENU_SEL = '.wblock-tc-quality-menu, .wblock-tc-sponsor-menu';
  const lastScroll = new WeakMap();
  let scrim = null;

  document.addEventListener('scroll', (e) => {
    const t = e.target;
    if (t && t.matches && t.matches(MENU_SEL)) lastScroll.set(t, t.scrollTop);
  }, true);

  const openMenus = () => [...document.querySelectorAll(MENU_SEL)]
    .filter((m) => !m.classList.contains('ytc-ghost') && m.style.display !== 'none' && m.style.display !== '');

  function closeAllMenus() {
    for (const m of openMenus()) m.style.display = 'none';
    document.querySelectorAll('.wblock-tc-sponsor-button').forEach((b) => b.setAttribute('aria-expanded', 'false'));
  }

  function showScrim() {
    if (scrim || !document.body) return;
    scrim = document.createElement('div');
    scrim.className = 'ytc-scrim';
    // Keep the page from seeing these events. Don't preventDefault: that would cancel the click.
    const swallow = (e) => e.stopPropagation();
    ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'touchstart', 'touchmove', 'touchend', 'dblclick', 'contextmenu']
      .forEach((type) => scrim.addEventListener(type, swallow));
    scrim.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      closeAllMenus();
    });
    document.body.appendChild(scrim);
  }
  function hideScrim() {
    if (!scrim) return;
    const s = scrim;
    scrim = null;
    // Remove after the tap that closed the menu has finished, so it can't land underneath.
    setTimeout(() => s.remove(), 350);
  }

  function animateClose(menu) {
    if (!CONFIG.glassStyles || !document.body) return;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const ghost = menu.cloneNode(true);
    ghost.classList.add('ytc-ghost');
    ghost.removeAttribute('id');
    ghost.setAttribute('aria-hidden', 'true');
    ghost.style.display = 'block';
    document.body.appendChild(ghost);
    ghost.scrollTop = lastScroll.get(menu) || 0;
    const done = () => ghost.remove();
    ghost.addEventListener('animationend', done, { once: true });
    setTimeout(done, 600);
  }

  if (CONFIG.glassStyles) {
    new MutationObserver((records) => {
      for (const r of records) {
        const el = r.target;
        if (!el.matches || !el.matches(MENU_SEL) || el.classList.contains('ytc-ghost')) continue;
        const wasOpen = /display:\s*block/.test(r.oldValue || '');
        const isOpen = el.style.display === 'block';
        if (!wasOpen && isOpen) {
          if (el.parentNode !== document.body) document.body.appendChild(el);
          showScrim();
          setUiShown(true);
        } else if (wasOpen && !isOpen) {
          animateClose(el);
          if (!openMenus().length) { hideScrim(); resetUiTimer(); }
        }
      }
    }).observe(document, { subtree: true, attributes: true, attributeFilter: ['style'], attributeOldValue: true });
  }

  // ─── Haptic tap for the switches ───────────────────────────────────────
  // Web pages can't call the Taptic Engine directly, but Safari plays the system switch
  // haptic when an <input type="checkbox" switch> is toggled. Toggle a hidden one.
  let hapticLabel = null;
  function haptic() {
    try {
      if (!hapticLabel) {
        hapticLabel = document.createElement('label');
        hapticLabel.setAttribute('aria-hidden', 'true');
        hapticLabel.style.cssText = 'position:fixed;left:-100px;top:0;width:1px;height:1px;overflow:hidden;opacity:0;pointer-events:none';
        const input = document.createElement('input');
        input.type = 'checkbox';
        input.setAttribute('switch', '');
        input.tabIndex = -1;
        hapticLabel.appendChild(input);
        hapticLabel.addEventListener('click', (e) => e.stopPropagation());
        document.body.appendChild(hapticLabel);
      }
      hapticLabel.click();
    } catch (_) { /* ignore */ }
  }
  document.addEventListener('change', (e) => {
    const t = e.target;
    if (t && t.matches && t.matches('.wblock-tc-sponsor-menu input[type="checkbox"]')) haptic();
  }, true);

  // ─── Show and hide the buttons exactly when Safari's controls do ───────
  // Same rules as Safari's own media controls (WebKit auto-hide-controller.js):
  // shown while paused; while playing they fade 4 s after the last touch; a tap on the
  // video toggles them, except a tap on a control; fade in 0.1 s, fade out 0.25 s.
  const AUTO_HIDE_MS = 4000;
  let uiShown = true;
  let uiTimer = null;
  let pointersDown = 0;
  let tapStart = null;
  let nextTapCanFade = false;

  function setUiShown(on) {
    uiShown = on;
    document.documentElement.classList.toggle('ytc-ui-on', on);
    resetUiTimer();
  }
  const activeVideo = () => getVideo(getPlayer());
  const canFade = () => {
    const v = activeVideo();
    return !!v && !v.paused && !v.ended && !openMenus().length;
  };
  function resetUiTimer() {
    clearTimeout(uiTimer);
    if (!uiShown || !canFade()) return;
    uiTimer = setTimeout(() => {
      if (canFade() && !pointersDown) setUiShown(false);
    }, AUTO_HIDE_MS);
  }
  function inPlayer(x, y) {
    const p = getPlayer();
    if (!p) return false;
    const r = p.getBoundingClientRect();
    return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
  }
  // Rough map of where Safari draws its inline controls, plus our own buttons.
  function inControls(x, y) {
    const tb = document.querySelector('.wblock-tc-toolbar');
    if (tb) {
      for (const b of tb.querySelectorAll('button')) {
        const r = b.getBoundingClientRect();
        if (r.width && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return true;
      }
    }
    const v = activeVideo();
    if (!v) return false;
    const r = v.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    return y - r.top < 44 || r.bottom - y < 64 || (Math.abs(x - cx) < 130 && Math.abs(y - cy) < 40);
  }

  const outsideUi = (e) => !(e.target && e.target.closest && e.target.closest(`${MENU_SEL}, .ytc-scrim`));
  document.addEventListener('pointerdown', (e) => {
    if (!outsideUi(e) || !inPlayer(e.clientX, e.clientY)) return;
    pointersDown++;
    nextTapCanFade = uiShown;
    tapStart = { x: e.clientX, y: e.clientY, t: Date.now() };
    if (e.pointerType === 'mouse') setUiShown(true);
    clearTimeout(uiTimer);
  }, true);
  const pointerEnd = (e) => {
    if (!tapStart) return;
    pointersDown = Math.max(0, pointersDown - 1);
    const isTap = e.type === 'pointerup' && Math.hypot(e.clientX - tapStart.x, e.clientY - tapStart.y) < 12;
    tapStart = null;
    if (isTap && e.pointerType !== 'mouse') setUiShown(!(nextTapCanFade && !inControls(e.clientX, e.clientY)));
    else resetUiTimer();
  };
  document.addEventListener('pointerup', pointerEnd, true);
  document.addEventListener('pointercancel', pointerEnd, true);
  document.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse' || !outsideUi(e)) return;
    if (inPlayer(e.clientX, e.clientY)) {
      if (!uiShown) setUiShown(true);
      if (inControls(e.clientX, e.clientY)) clearTimeout(uiTimer);
      else resetUiTimer();
    } else if (uiShown && canFade()) {
      setUiShown(false);
    }
  }, true);
  // Media events don't bubble, but capture listeners on the document still see them.
  for (const type of ['pause', 'ended', 'emptied']) document.addEventListener(type, () => setUiShown(true), true);
  for (const type of ['play', 'playing']) document.addEventListener(type, resetUiTimer, true);
  if (document.documentElement) document.documentElement.classList.add('ytc-ui-on');
  else addEventListener('DOMContentLoaded', () => document.documentElement.classList.toggle('ytc-ui-on', uiShown), { once: true });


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
