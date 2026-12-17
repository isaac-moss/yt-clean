// Evaluate JS in the iPhone's visible YouTube tab through ios_webkit_debug_proxy.
//   ios_webkit_debug_proxy -c <UDID>:9222      (phone on USB, Web Inspector on)
//   node tools/cdp_eval.mjs '<expression>'     (or pipe the expression on stdin)
//   CDP_TAB='x\.com' node tools/cdp_eval.mjs …  (another site's visible tab)
// Promises are awaited; the value comes back as JSON. The proxy speaks WebKit's protocol,
// so commands are wrapped in Target.sendMessageToTarget (targetId from Target.targetCreated).
import { readFileSync } from 'node:fs';
const port = process.env.CDP_PORT || 9222;

export async function connect(wsUrl) {
  const ws = new WebSocket(wsUrl);
  await new Promise((ok, bad) => { ws.onopen = ok; ws.onerror = bad; });
  let targetId, seq = 0; const pending = new Map(); const listeners = [];
  const ready = new Promise(res => {
    ws.onmessage = m => {
      const msg = JSON.parse(m.data);
      if (msg.method === 'Target.targetCreated' && !msg.params.targetInfo.isProvisional) { targetId ??= msg.params.targetInfo.targetId; res(); }
      // a reload/navigation can swap the page to a new target
      if (msg.method === 'Target.didCommitProvisionalTarget') targetId = msg.params.newTargetId;
      if (msg.method === 'Target.dispatchMessageFromTarget') {
        const inner = JSON.parse(msg.params.message);
        if (inner.id && pending.has(inner.id)) { pending.get(inner.id)(inner); pending.delete(inner.id); }
        else listeners.forEach(f => f(inner));
      }
    };
  });
  await ready;
  const send = (method, params = {}) => new Promise(res => {
    const id = ++seq; pending.set(id, res);
    ws.send(JSON.stringify({ id: 1e6 + id, method: 'Target.sendMessageToTarget',
      params: { targetId, message: JSON.stringify({ id, method, params }) } }));
  });
  const raw = async expr => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true });
    if (r.error) throw new Error(JSON.stringify(r.error));
    if (r.result.wasThrown) throw new Error(r.result.result?.description || JSON.stringify(r.result));
    return r.result.result?.value;
  };
  // WebKit's Runtime.evaluate can't await, so a promise's result is parked in a page global
  // and polled.
  const evaluate = async (expr, timeoutMs = 20000) => {
    const key = '__ytcEval' + Date.now() + Math.random().toString(36).slice(2);
    await raw(`(() => { window.${key} = { done: false }; Promise.resolve((0, eval)(${JSON.stringify(expr)}))
      .then(v => { window.${key} = { done: true, v: JSON.stringify(v) }; },
            e => { window.${key} = { done: true, err: String(e && e.stack || e) }; }); })()`);
    const end = Date.now() + timeoutMs;
    while (Date.now() < end) {
      const s = await raw(`window.${key}`);
      if (s && s.done) { await raw(`delete window.${key}`); if (s.err) throw new Error(s.err); return s.v === undefined ? undefined : JSON.parse(s.v); }
      await new Promise(r => setTimeout(r, 50));
    }
    throw new Error('evaluate timed out');
  };
  return { ws, send, evaluate, on: f => listeners.push(f), close: () => ws.close() };
}

// CDP_TAB=<regex> picks another site's tab, e.g. CDP_TAB='x\.com' for X Clean.
export async function youtubeTab(re = new RegExp(process.env.CDP_TAB || 'youtube\\.com/watch')) {
  const ts = (await (await fetch(`http://localhost:${port}/json`)).json()).filter(t => re.test(t.url));
  for (const t of ts) {
    // background tabs are suspended and never answer: give each a few seconds
    let c;
    const vis = await Promise.race([
      connect(t.webSocketDebuggerUrl).then(x => (c = x).evaluate('document.visibilityState', 3000)).catch(() => null),
      new Promise(r => setTimeout(() => r(null), 4000))]);
    if (vis === 'visible') return c;
    try { c?.close(); } catch (_) {}
  }
  throw new Error('no visible tab matching ' + re + ' (' + ts.length + ' found)');
}

// Load the local YouTube-Clean.user.js into the tab instead of wBlock's copy: WebKit's
// bootstrap script runs at document start before wBlock's userscripts, and the local copy sets
// __ytClean4Loaded first, so wBlock's copy quits. Only lasts while this connection is open.
export async function loadDevBuild(c) {
  const src = readFileSync(new URL('../YouTube-Clean.user.js', import.meta.url), 'utf8');
  const stamp = new Date().toISOString();
  const boot = `window.__ytcDev = { stamp: ${JSON.stringify(stamp)}, first: !window.__ytClean4Loaded };\n${src}`;
  await c.send('Page.enable'); // the bootstrap script is ignored without it
  const r = await c.send('Page.setBootstrapScript', { source: boot });
  if (r.error) throw new Error('setBootstrapScript: ' + JSON.stringify(r.error));
  await c.send('Page.reload', {});
  const end = Date.now() + 30000;
  for (;;) {
    await new Promise(r => setTimeout(r, 500));
    try {
      const st = await c.evaluate(`({ dev: window.__ytcDev || null, ready: !!document.querySelector('.wblock-tc-toolbar .wblock-tc-sponsor-button') && !!document.querySelector('.wblock-tc-sponsor-menu') })`, 3000);
      if (st.dev && st.dev.stamp === stamp && st.ready) {
        if (!st.dev.first) throw new Error('wBlock copy ran before the dev copy');
        return stamp;
      }
    } catch (e) { if (/wBlock copy/.test(e.message)) throw e; }
    if (Date.now() > end) throw new Error('page did not come back with the dev build');
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const expr = process.argv[2] ?? readFileSync(0, 'utf8');
  const timer = setTimeout(() => { console.error('timeout'); process.exit(2); }, 30000);
  try {
    const c = await youtubeTab();
    const v = await c.evaluate(expr);
    console.log(typeof v === 'string' ? v : JSON.stringify(v, null, 1));
    clearTimeout(timer); c.close(); process.exit(0);
  } catch (e) { console.error(e.message); process.exit(1); }
}
