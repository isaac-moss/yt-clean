// ==UserScript==
// @name         X Clean (iOS)
// @namespace    io.github.isaac-moss.yt-clean
// @version      1.5
// @description  Removes promoted posts, promoted accounts and promoted trends on X (x.com) before they are drawn, with a page-level fallback. Links skip the t.co and youtu.be redirects.
// @match        https://x.com/*
// @match        https://mobile.x.com/*
// @match        https://twitter.com/*
// @match        https://mobile.twitter.com/*
// @run-at       document-start
// @inject-into  auto
// @grant        none
// @downloadURL  https://raw.githubusercontent.com/isaac-moss/yt-clean/main/X-Clean.user.js
// @updateURL    https://raw.githubusercontent.com/isaac-moss/yt-clean/main/X-Clean.user.js
// ==/UserScript==

(function () {
  'use strict';
  if (window.__xClean1Loaded) return;
  window.__xClean1Loaded = true;

  // ─── 1. Data layer ─────────────────────────────────────────────────────
  // X's timelines, search, replies, "Who to follow" and trends all arrive as GraphQL JSON.
  // Promoted items carry promotedMetadata (or an ad/promoted entry id or client-event
  // component). They are cut out of the JSON before X's code reads it, so nothing is
  // drawn and no gap is left. Both ways X reads responses are covered: fetch's
  // Response.json()/text() and XMLHttpRequest's response/responseText.
  //
  // This has to run in the page's own JavaScript world. x.com's CSP allows inline scripts
  // only with its per-load nonce, so wBlock's "page" injection is blocked there and the
  // script used to do nothing at all. It is now injected as "auto": wBlock falls back to
  // its content world, and this function is put into the page as a <script> carrying the
  // nonce read from X's own first inline script (which comes before X's app bundle loads).
  function dataLayer() {
    if (window.__xClean1Data) return;
    window.__xClean1Data = true;
    const AD_KEYS = ['promotedMetadata', 'promoted_metadata', 'adMetadata', 'ad_metadata',
      'advertisingMetadata', 'advertising_metadata'];
    const AD_ID = /^(promoted|ad-|ad_|advert|sponsored)/i;
    // components such as "promoted_tweet" and the 2026 app's "for_you_promoted"
    const AD_COMPONENT = /^(promoted|advert|sponsored|ad[-_]|promo[-_])|(^|_)promoted(_|$)/i;
    const AD_LABEL = /^(promoted|sponsored|ad|anuncio|patrocinado|publicité|sponsorisé|anzeige|gesponsert|広告|プロモーション|已推广|广告|推廣|광고|реклама|promosi|iklan|reklam)\b/i;
    const HINTS = ['romoted', 'dMetadata', 'd_metadata', 'dvertis', 'ponsor'];

    function hasAdKey(o) {
      for (const k of AD_KEYS) if (o[k]) return true;
      return false;
    }

    // Is this array element (a timeline entry, module item, user, trend…) an ad?
    function isAd(x) {
      if (!x || typeof x !== 'object') return false;
      // X's 2026 web app sends the same timeline in snake_case (entry_id, client_event_info…).
      const id = x.entryId || x.entry_id, mid = x.moduleEntryId || x.module_entry_id;
      if (typeof id === 'string' && AD_ID.test(id)) return true;
      if (typeof mid === 'string' && AD_ID.test(mid)) return true;
      // Look a few levels down the usual wrappers: content / item / itemContent / tweet_results.
      const stack = [[x, 0]];
      while (stack.length) {
        const [o, d] = stack.pop();
        if (!o || typeof o !== 'object' || Array.isArray(o)) continue;
        if (hasAdKey(o)) return true;
        const ce = o.clientEventInfo || o.client_event_info;
        if (ce && typeof ce.component === 'string' && AD_COMPONENT.test(ce.component)) return true;
        const sc = o.socialContext || o.social_context;
        if (sc && typeof sc.text === 'string' && AD_LABEL.test(sc.text.trim()) && /promot|sponsor/i.test(JSON.stringify(sc))) return true;
        if (d >= 5) continue;
        for (const k of ['content', 'item', 'itemContent', 'item_content', 'tweet_results', 'result', 'tweet', 'user_results', 'trend']) {
          if (o[k] && typeof o[k] === 'object') stack.push([o[k], d + 1]);
        }
      }
      return false;
    }

    function clean(node, depth) {
      if (!node || typeof node !== 'object' || depth > 60) return false;
      let changed = false;
      if (Array.isArray(node)) {
        for (let i = node.length - 1; i >= 0; i--) {
          if (isAd(node[i])) { node.splice(i, 1); changed = true; } else if (clean(node[i], depth + 1)) changed = true;
        }
        return changed;
      }
      for (const k in node) {
        const v = node[k];
        if (v && typeof v === 'object' && clean(v, depth + 1)) changed = true;
      }
      return changed;
    }

    // ─── t.co bypass ───
    // X wraps every outbound link in a t.co redirect, which can fail or hang (and tracks).
    // Every post's JSON carries the pair {url: "https://t.co/…", expanded_url: "https://…"},
    // so those pairs are collected here and links go straight to the real address.
    const TCO = new Map();
    const TCO_RE = /^https?:\/\/t\.co\/[A-Za-z0-9]+$/;
    function harvest(node, depth) {
      if (!node || typeof node !== 'object' || depth > 60) return;
      if (Array.isArray(node)) { for (const v of node) harvest(v, depth + 1); return; }
      const u = node.url, x = node.expanded_url || node.expandedUrl;
      if (typeof u === 'string' && typeof x === 'string' && TCO_RE.test(u) && /^https?:\/\//.test(x)) {
        TCO.set(u.replace(/^http:/, 'https:'), x);
      }
      for (const k in node) {
        const v = node[k];
        if (v && typeof v === 'object') harvest(v, depth + 1);
      }
    }
    // youtu.be is a second redirect that often never loads on iOS, so it is skipped too:
    // youtu.be/ID?t=42&si=… → www.youtube.com/watch?v=ID&t=42 (si/feature are tracking).
    const YT_SHORT = /^https?:\/\/(?:www\.)?youtu\.be\/([A-Za-z0-9_-]{6,})\/?(\?[^#]*)?(#.*)?$/;
    const unYoutuBe = (href) => {
      const m = typeof href === 'string' && href.match(YT_SHORT);
      if (!m) return null;
      const q = new URLSearchParams(m[2] || '');
      q.delete('si'); q.delete('feature'); q.delete('v');
      const rest = q.toString();
      return 'https://www.youtube.com/watch?v=' + m[1] + (rest ? '&' + rest : '') + (m[3] || '');
    };
    const realHref = (href) => {
      if (typeof href !== 'string') return null;
      if (/^https?:\/\/t\.co\//.test(href)) {
        const x = TCO.get(href.split(/[?#]/)[0].replace(/^http:/, 'https:'));
        return x ? (unYoutuBe(x) || x) : null;
      }
      return unYoutuBe(href);
    };
    function fixLink(a) {
      const real = realHref(a.href);
      if (real) a.href = real;
      return real;
    }
    // Before X's own click handler (and the browser) reads the link.
    for (const ev of ['click', 'auxclick', 'mousedown', 'touchstart', 'contextmenu']) {
      document.addEventListener(ev, (e) => {
        const a = e.target && e.target.closest && e.target.closest('a[href*="t.co/"], a[href*="youtu.be/"]');
        if (a) fixLink(a);
      }, true);
    }
    // Links X opens itself (window.open) rather than through an <a>.
    try {
      const origOpen = window.open;
      window.open = function (url) {
        const real = realHref(String(url || ''));
        if (real) { const args = Array.from(arguments); args[0] = real; return origOpen.apply(this, args); }
        return origOpen.apply(this, arguments);
      };
    } catch (_) { /* ignore */ }
    // Rewrite drawn links too, so long-press / copy / hover show the real address.
    const sweepLinks = () => { document.querySelectorAll('a[href*="//t.co/"], a[href*="youtu.be/"]').forEach(fixLink); };
    let linkQueued = false;
    const linkObs = new MutationObserver(() => {
      if (linkQueued) return;
      linkQueued = true;
      requestAnimationFrame(() => { linkQueued = false; sweepLinks(); });
    });
    const startLinks = () => linkObs.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['href'] });
    if (document.documentElement) startLinks();
    else document.addEventListener('DOMContentLoaded', startLinks, { once: true });

    function cleanText(text) {
      if (typeof text !== 'string' || text.length < 20) return text;
      const c = text.charCodeAt(0);
      if (c !== 123 && c !== 91) return text; // not JSON
      if (!HINTS.some((h) => text.includes(h))) return text;
      try {
        const obj = JSON.parse(text);
        return clean(obj, 0) ? JSON.stringify(obj) : text;
      } catch (_) {
        return text;
      }
    }

    function isApi(url) {
      return typeof url === 'string' && /\/(i\/api|graphql|1\.1|2)\//.test(url) && !/live_pipeline|\/stream/.test(url);
    }

    // fetch itself: X can read a response as a stream rather than through json()/text(),
    // which skipped the hooks below. API responses are now read whole, cleaned, and handed
    // back as a fresh Response, so every way of reading them sees the cleaned data.
    try {
      const origFetch = window.fetch;
      window.fetch = async function (input, init) {
        const res = await origFetch.apply(this, arguments);
        try {
          const url = res.url || (typeof input === 'string' ? input : input && input.url) || '';
          const type = res.headers.get('content-type') || '';
          if (!isApi(url) || !/json/i.test(type) || res.status === 204) return res;
          const text = await res.clone().text();
          if (text.includes('"expanded_url"')) { try { harvest(JSON.parse(text), 0); } catch (_) { /* ignore */ } }
          const out = cleanText(text);
          if (out === text) return res;
          const fresh = new Response(out, { status: res.status, statusText: res.statusText, headers: res.headers });
          Object.defineProperty(fresh, 'url', { value: res.url });
          Object.defineProperty(fresh, 'redirected', { value: res.redirected });
          Object.defineProperty(fresh, 'type', { value: res.type });
          fresh.__xcClean = true;
          return fresh;
        } catch (_) {
          return res;
        }
      };
    } catch (_) { /* ignore */ }

    // JSON.parse: anything parsed from text that still carries ad data is cleaned too.
    try {
      const origParse = JSON.parse;
      JSON.parse = function (text, reviver) {
        const v = origParse.call(this, text, reviver);
        if (typeof text === 'string' && v && typeof v === 'object' && text.includes('t.co/') && /"expanded_?[uU]rl"/.test(text)) {
          try { harvest(v, 0); } catch (_) { /* ignore */ }
        }
        if (typeof text === 'string' && text.length > 200 && v && typeof v === 'object' && HINTS.some((h) => text.includes(h))) {
          try { clean(v, 0); } catch (_) { /* ignore */ }
        }
        return v;
      };
    } catch (_) { /* ignore */ }

    // fetch
    try {
      const RP = Response.prototype;
      const origJson = RP.json;
      const origText = RP.text;
      RP.json = async function () {
        if (!isApi(this.url)) return origJson.call(this);
        const t = await origText.call(this);
        return JSON.parse(cleanText(t));
      };
      RP.text = async function () {
        const t = await origText.call(this);
        return isApi(this.url) ? cleanText(t) : t;
      };
    } catch (_) { /* ignore */ }

    // XMLHttpRequest
    try {
      const XP = XMLHttpRequest.prototype;
      const origOpen = XP.open;
      XP.open = function (method, url) {
        this.__xcUrl = String(url || '');
        return origOpen.apply(this, arguments);
      };
      const rtDesc = Object.getOwnPropertyDescriptor(XP, 'responseText');
      const rDesc = Object.getOwnPropertyDescriptor(XP, 'response');
      const cached = new WeakMap();
      const cleaned = (xhr, raw) => {
        if (xhr.readyState !== 4 || !isApi(xhr.__xcUrl)) return raw;
        const hit = cached.get(xhr);
        if (hit && hit.raw === raw) return hit.out;
        const out = cleanText(raw);
        cached.set(xhr, { raw, out });
        return out;
      };
      if (rtDesc && rtDesc.get) {
        Object.defineProperty(XP, 'responseText', {
          configurable: true, enumerable: rtDesc.enumerable,
          get() { return cleaned(this, rtDesc.get.call(this)); },
        });
      }
      if (rDesc && rDesc.get) {
        Object.defineProperty(XP, 'response', {
          configurable: true, enumerable: rDesc.enumerable,
          get() {
            const r = rDesc.get.call(this);
            if (this.readyState !== 4 || !isApi(this.__xcUrl)) return r;
            if (typeof r === 'string') return cleaned(this, r);
            if (r && typeof r === 'object' && !(r instanceof ArrayBuffer) && !(r instanceof Blob)) {
              try { clean(r, 0); } catch (_) { /* ignore */ }
            }
            return r;
          },
        });
      }
    } catch (_) { /* ignore */ }
  }

  const MARK = 'data-xclean-data';
  function tryInject(nonce) {
    const root = document.head || document.documentElement;
    if (!root) return false;
    if (document.documentElement.hasAttribute(MARK)) return true;
    const s = document.createElement('script');
    if (nonce) s.nonce = nonce;
    s.textContent = '(' + dataLayer + ')();document.documentElement.setAttribute(' + JSON.stringify(MARK) + ',"");';
    root.appendChild(s);
    s.remove();
    return document.documentElement.hasAttribute(MARK);
  }
  if (!tryInject('')) {
    const nonceOf = (n) => (n && n.nodeName === 'SCRIPT' && (n.nonce || n.getAttribute('nonce'))) || '';
    const tryAll = () => {
      for (const s of document.scripts) { const n = nonceOf(s); if (n && tryInject(n)) return true; }
      return false;
    };
    if (!tryAll()) {
      let plainTried = !!document.documentElement;
      const mo = new MutationObserver((recs) => {
        if (!plainTried && document.documentElement) {
          plainTried = true;
          if (tryInject('')) { mo.disconnect(); return; }
        }
        for (const r of recs) for (const n of r.addedNodes) {
          const nonce = nonceOf(n);
          if (nonce && tryInject(nonce)) { mo.disconnect(); return; }
        }
      });
      mo.observe(document, { childList: true, subtree: true });
      document.addEventListener('DOMContentLoaded', () => { tryAll(); mo.disconnect(); }, { once: true });
    }
  }

  // ─── 2. Page fallback ──────────────────────────────────────────────────
  // Runs in whichever world wBlock gave us (the DOM is shared). Anything that still gets
  // drawn as an ad is collapsed with its whole timeline row, so no gap is left.
  //
  // X's 2026 web app (Tailwind, no data-testid): each post is
  //   li[data-index] > div[role="article"][data-href="/user/status/id"][aria-labelledby="…-author …-time …"]
  // Every post lists the same label ids, but a promoted post has no "-time" element (organic
  // posts always show their age), and its links carry X's ad click id, twclid=. Measured on
  // the home timeline against the GraphQL promoted entries: each rule caught every ad and no
  // organic post. The open post on a post's own page has no role="article" wrapper, so these
  // never touch it.
  //
  // Older layout (data-testid): ad tracking marker, or a post drawn without a <time>.
  const POST = 'div[role="article"][aria-labelledby][data-href*="/status/"]';
  const CSS = `
    li[data-index]:has(> ${POST} a[href*="twclid="]),
    li[data-index]:has(> ${POST} [id$="-author"]):not(:has(> ${POST} [id$="-time"])),
    ${POST}:has(a[href*="twclid="]),
    div[data-testid="cellInnerDiv"]:has(article[data-testid="tweet"]):not(:has(article[data-testid="tweet"] time)),
    div[data-testid="cellInnerDiv"]:has([data-testid="placementTracking"] article),
    div[data-testid="cellInnerDiv"]:has(article [data-testid="placementTracking"]),
    div[data-testid="UserCell"]:has([data-testid="placementTracking"]),
    div[data-testid="trend"]:has([data-testid="placementTracking"]),
    [data-xclean-ad] { display: none !important; }
  `;
  function addStyle() {
    const root = document.head || document.documentElement;
    if (!root) return false;
    if (document.getElementById('xclean-style')) return true;
    const s = document.createElement('style');
    s.id = 'xclean-style';
    s.textContent = CSS;
    root.appendChild(s);
    return true;
  }
  if (!addStyle()) {
    const mo = new MutationObserver(() => { if (addStyle()) mo.disconnect(); });
    mo.observe(document, { childList: true, subtree: true });
  }

  // Script sweep (engines without :has(), and posts the CSS can't judge alone): a post is an
  // ad when its own labels (aria-labelledby ids) include an author but no "-time", when it
  // links out with twclid=, or when it shows an "Ad" / "Promoted" / "Ad from site.com" line.
  const AD_TEXT = /^(Ad|Promoted|Sponsored|Anuncio|Patrocinado|Publicité|Anzeige|広告|プロモーション|광고|Реклама)(\s+(from|de|von|de la|da)(\s+\S+)?)?$/i;
  function hasAdLabel(root, textSel) {
    for (const sp of root.querySelectorAll('span, div, a')) {
      if (sp.childElementCount) continue;
      const t = sp.textContent.trim();
      if (t.length <= 60 && AD_TEXT.test(t) && !(textSel && sp.closest(textSel))) return true;
    }
    return false;
  }
  function mark(el, ad) {
    if (ad) el.setAttribute('data-xclean-ad', '');
    else if (el.hasAttribute('data-xclean-ad')) el.removeAttribute('data-xclean-ad');
  }
  function sweep() {
    // 2026 layout
    document.querySelectorAll(POST).forEach((row) => {
      const sig = row.textContent.length + ':' + row.childElementCount;
      if (row.__xcSig === sig) return;
      row.__xcSig = sig;
      const ids = (row.getAttribute('aria-labelledby') || '').split(/\s+/);
      const own = (part) => ids.some((i) => i.endsWith('-' + part) && document.getElementById(i));
      const ad = (own('author') && !own('time')) || !!row.querySelector('a[href*="twclid="]')
        || hasAdLabel(row, '[id$="-text"]');
      // the whole row when it holds only this post, else just the post (threads in replies)
      const li = row.closest('li');
      const target = li && li.querySelectorAll(POST).length === 1 ? li : row;
      mark(target, ad);
    });
    // older layout
    document.querySelectorAll('article[data-testid="tweet"]').forEach((a) => {
      const sig = a.textContent.length;
      if (a.__xcSig === sig) return;
      a.__xcSig = sig;
      const ad = !a.querySelector('time') || !!a.querySelector('[data-testid="placementTracking"]')
        || hasAdLabel(a, '[data-testid="tweetText"]');
      mark(a.closest('div[data-testid="cellInnerDiv"]') || a, ad);
    });
  }
  const start = () => {
    sweep();
    let queued = false;
    new MutationObserver(() => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => { queued = false; sweep(); });
    }).observe(document.body || document.documentElement, { childList: true, subtree: true });
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
})();
