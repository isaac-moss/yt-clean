// Record Safari's native quality menu (and our panel) as the user taps them on the phone.
// Recording starts only after the first tap on the quality button (that open is the "arm" tap),
// and stops when the taps are done, after MAX_S seconds, or as soon as the YouTube tab is not
// on screen (never records other apps).
//   node tools/native_session.mjs out.mov [quality opens after arming=3] [panel opens=2]
// Writes out.mov and out.events.json (wall-clock ms of every open/close, plus REC_START).
import { youtubeTab } from './cdp_eval.mjs';
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
const out = process.argv[2];
const wantQ = Number(process.argv[3] ?? 3), wantP = Number(process.argv[4] ?? 2);
const MAX_S = 75;
const HOOK = `(() => {
  if (window.__ytcEv) return 'already';
  const ev = window.__ytcEv = [];
  const push = (k) => ev.push([k, Date.now()]);
  document.addEventListener('focusin', (e) => { if (e.target.matches && e.target.matches('select.ytc-quality-select')) push('qopen'); }, true);
  document.addEventListener('focusout', (e) => { if (e.target.matches && e.target.matches('select.ytc-quality-select')) push('qclose'); }, true);
  let was = false;
  new MutationObserver(() => {
    const m = document.querySelector('.wblock-tc-sponsor-menu');
    const open = !!m && m.style.display === 'block';
    if (open !== was) { was = open; push(open ? 'popen' : 'pclose'); }
  }).observe(document, { subtree: true, attributes: true, attributeFilter: ['style'] });
  return 'installed';
})()`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let c = null;
async function ask(expr) {
  for (let i = 0; i < 6; i++) {
    try { if (!c) c = await youtubeTab(); return await c.evaluate(expr, 3000); }
    catch (_) { try { c && c.close(); } catch (__) {} c = null; await sleep(500); }
  }
  return null; // unreachable for ~3 s
}
console.log('hook', await ask(HOOK));
console.log('waiting for a tap on the quality button…');
const t0 = Date.now();
for (;;) {
  const ev = await ask('window.__ytcEv');
  if (ev && ev.some(([k]) => k === 'qopen')) break;
  if (Date.now() - t0 > 15 * 60000) { console.log('no tap in 15 min'); process.exit(1); }
  await sleep(150);
}
const rec = spawn(new URL('./record_iphone', import.meta.url).pathname, [out, String(MAX_S), 'iPhone']);
let recStart = null;
rec.stdout.on('data', (d) => { const m = /REC_START (\S+)/.exec(String(d)); if (m) recStart = Number(m[1]) * 1000; process.stdout.write(d); });
const recDone = new Promise((r) => rec.on('exit', r));
console.log('recording');
let stopReason = 'timeout';
for (;;) {
  await sleep(400);
  if (rec.exitCode !== null) break;
  const st = await ask('[document.visibilityState, window.__ytcEv]');
  if (!st || st[0] !== 'visible') { stopReason = st ? 'tab hidden' : 'phone unreachable'; break; }
  const after = st[1].filter(([, t]) => recStart && t > recStart);
  const n = (k) => after.filter(([x]) => x === k).length;
  if (n('qclose') >= wantQ && n('pclose') >= wantP) { stopReason = 'done'; await sleep(1200); break; }
}
if (rec.exitCode === null) rec.kill('SIGINT');
await recDone;
const ev = (await ask('window.__ytcEv')) || [];
writeFileSync(out.replace(/\.mov$/, '.events.json'), JSON.stringify({ recStart, stopReason, ev }, null, 1));
console.log('stopped:', stopReason, JSON.stringify(ev.filter(([, t]) => recStart && t > recStart).map(([k, t]) => [k, t - recStart])));
process.exit(0);
