// ==UserScript==
// @name         Meituan Mini App (iOS)
// @namespace    io.github.isaac-moss.yt-clean
// @version      1.1
// @description  Opens dpurl.cn share links in the Meituan mini program in WeChat instead of the Meituan app.
// @match        https://*.dianping.com/cube/evoke/*
// @match        http://*.dianping.com/cube/evoke/*
// @run-at       document-start
// @inject-into  page
// @grant        none
// @noframes
// @downloadURL  https://raw.githubusercontent.com/isaac-moss/yt-clean/main/Meituan-MiniApp.user.js
// @updateURL    https://raw.githubusercontent.com/isaac-moss/yt-clean/main/Meituan-MiniApp.user.js
// ==/UserScript==

// How it works: a dpurl.cn link redirects to Dianping's "open in app" page
// (w.dianping.com/cube/evoke/meituan.html). That page looks up the shared item and then
// tries to launch the Meituan app with an imeituan:// link. This script runs in the page
// itself (so it can intercept the page's own calls), catches that imeituan:// link, and
// sends it to WeChat instead, loading the page inside the Meituan mini program's web view.

(function () {
  'use strict';
  if (window.__mtMiniLoaded) return;
  window.__mtMiniLoaded = true;

  // ─── Settings ──────────────────────────────────────────────────────────
  const CFG = {
    appId: 'wxde8ac0a21135c07d',   // 美团 mini program
    h5Path: 'index/pages/h5/h5',    // its built-in web page viewer
    autoOpen: false,                // true = jump straight to WeChat, no sheet
    fallbackMs: 3000,               // if nothing is caught by then, offer the page itself
    debug: true,                    // logs to the Web Inspector console
  };

  const log = (...a) => CFG.debug && console.log('[Meituan Mini App]', ...a);
  const isDeepLink = (u) => typeof u === 'string' && /^i?meituan:\/\//i.test(u);
  const isTrusted = (u) => {
    try { return /(^|\.)(meituan\.com|dianping\.com|meituan\.net)$/i.test(new URL(u).hostname); }
    catch (e) { return false; }
  };

  // imeituan:// app link → a web page the mini program can show (null if there is none)
  //   …/web?url=<page>                                  → <page>
  //   …/mrn?mrn_biz=meishi…&poiId=<id> (restaurant)     → meishi.meituan.com/i/poi/<id>
  function toWebUrl(target) {
    if (isDeepLink(target)) {
      try {
        const q = new URL(target.replace(/^i?meituan:/i, 'https:')).searchParams;
        const inner = q.get('url');
        if (inner && isTrusted(inner)) return inner;
        const poi = q.get('poiId') || q.get('poiid') || q.get('id');
        const food = q.get('mrn_biz') === 'meishi' || /food-poi/.test(q.get('mrn_entry') || '');
        if (poi && /^\d+$/.test(poi) && food) return 'https://meishi.meituan.com/i/poi/' + poi;
      } catch (e) {}
      return null;
    }
    return isTrusted(target) ? target : null;
  }

  function wechatLink(webUrl) {
    const p = new URLSearchParams({ appid: CFG.appId, env_version: 'release' });
    if (webUrl) {
      p.set('path', CFG.h5Path);
      p.set('query', 'weburl=' + encodeURIComponent(webUrl) + '&f_userId=1&f_openId=1&f_token=1');
    }
    return 'weixin://dl/business/?' + p.toString();
  }

  // ─── Catch the page's attempt to open the Meituan app ──────────────────
  let handled = false;

  // Usually the app link is right in this page's address: …/meituan.html?url=imeituan%3A%2F%2F…
  const fromAddress = new URLSearchParams(location.search).get('url');
  if (isDeepLink(fromAddress)) { handled = true; go(fromAddress); }

  function grab(u) {
    if (handled || !isDeepLink(u)) return false;
    handled = true;
    go(u);
    return true;
  }

  const origOpen = window.open;
  window.open = function (u, ...rest) {
    return grab(String(u)) ? null : origOpen.call(this, u, ...rest);
  };

  const origClick = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    if (!grab(this.href)) origClick.call(this);
  };

  // location.href = 'imeituan://…' (Safari with the Navigation API)
  if (window.navigation && navigation.addEventListener) {
    navigation.addEventListener('navigate', (e) => {
      if (grab(e.destination && e.destination.url)) e.preventDefault();
    });
  }

  // Hidden iframes / links added with an imeituan:// src or href
  new MutationObserver((muts) => {
    for (const m of muts) {
      if (m.type === 'attributes') { grab(m.target.getAttribute(m.attributeName)); continue; }
      for (const n of m.addedNodes) {
        if (n.nodeType !== 1) continue;
        for (const el of [n, ...n.querySelectorAll('[href],[src]')]) {
          grab(el.getAttribute('href')) || grab(el.getAttribute('src'));
        }
      }
    }
  }).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ['href', 'src'] });

  // Taps on the page's own "open app" button, if it is a plain link
  document.addEventListener('click', (e) => {
    const a = e.target.closest && e.target.closest('a[href]');
    if (a && grab(a.getAttribute('href'))) { e.preventDefault(); e.stopImmediatePropagation(); }
  }, true);

  window.addEventListener('load', () => setTimeout(() => {
    if (!handled) { handled = true; go(location.href); }
  }, CFG.fallbackMs));

  // ─── Open in WeChat ────────────────────────────────────────────────────
  function go(target) {
    const webUrl = toWebUrl(target);
    const link = wechatLink(webUrl);
    log('target:', target, '\nweb page:', webUrl, '\nWeChat link:', link);
    if (CFG.autoOpen) { location.href = link; return; }
    const show = () => sheet(target, webUrl, link);
    document.body ? show() : document.addEventListener('DOMContentLoaded', show, { once: true });
  }

  // iOS-style action sheet
  function sheet(target, webUrl, link) {
    document.getElementById('mt-mini-sheet')?.remove();
    const root = document.createElement('div');
    root.id = 'mt-mini-sheet';
    root.innerHTML = `
      <style>
        #mt-mini-sheet{position:fixed;inset:0;z-index:2147483647;display:flex;flex-direction:column;justify-content:flex-end;
          padding:0 8px calc(8px + env(safe-area-inset-bottom));background:rgba(0,0,0,.25);
          font:17px/1.3 -apple-system,system-ui,sans-serif;-webkit-tap-highlight-color:transparent}
        #mt-mini-sheet .g{border-radius:14px;overflow:hidden;margin-top:8px;background:rgba(250,250,250,.82);
          -webkit-backdrop-filter:blur(30px) saturate(180%);backdrop-filter:blur(30px) saturate(180%)}
        #mt-mini-sheet .t{padding:14px 16px;text-align:center;font-size:13px;color:#8a8a8e}
        #mt-mini-sheet button{display:block;width:100%;height:57px;border:0;background:none;font:inherit;font-size:20px;color:#007aff;
          border-top:.33px solid rgba(60,60,67,.29)}
        #mt-mini-sheet .g button:first-child{border-top:0}
        #mt-mini-sheet .c{font-weight:600}
        @media (prefers-color-scheme:dark){
          #mt-mini-sheet .g{background:rgba(40,40,40,.82)}
          #mt-mini-sheet button{color:#0a84ff;border-top-color:rgba(84,84,88,.6)}
        }
      </style>
      <div class="g">
        <div class="t">${webUrl ? 'Open this page in the Meituan mini program?' : 'No web page found for this link — open the Meituan mini program home?'}</div>
        <button data-a="wx">Open in WeChat</button>
        <button data-a="app">Open in Meituan App</button>
        <button data-a="copy">Copy Link</button>
      </div>
      <div class="g"><button class="c" data-a="x">Cancel</button></div>`;
    root.addEventListener('click', (e) => {
      const a = e.target.dataset && e.target.dataset.a;
      if (e.target === root || a === 'x') return root.remove();
      if (a === 'wx') location.href = link;
      if (a === 'app') location.href = isDeepLink(target) ? target
        : 'imeituan://www.meituan.com/web?url=' + encodeURIComponent(webUrl || target);
      if (a === 'copy') navigator.clipboard && navigator.clipboard.writeText(webUrl || target);
      root.remove();
    });
    document.body.appendChild(root);
  }
})();
