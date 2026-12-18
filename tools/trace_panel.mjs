// Open the SponsorBlock panel on the phone and record its motion every frame, then compare it
// with OPEN_TRACE (Safari's native menu, traced from screen recordings).
//   node tools/trace_panel.mjs [open|close] [--json out.json] [--dev] [--runs N]
// --dev reloads the tab with the local YouTube-Clean.user.js (see loadDevBuild).
import { youtubeTab, loadDevBuild } from './cdp_eval.mjs';
import { readFileSync, writeFileSync } from 'node:fs';
const mode = process.argv[2] === 'close' ? 'close' : 'open';
const jsonOut = process.argv.includes('--json') ? process.argv[process.argv.indexOf('--json') + 1] : null;

const src = readFileSync(new URL('../YouTube-Clean.user.js', import.meta.url), 'utf8');
const OPEN_TRACE = (() => { try { return eval(src.match(/const OPEN_TRACE = (\[[\s\S]*?\]);/)[1]); } catch (_) { return [[0, 1, 0, 1]]; } })(); // (4.37: replaced by OPEN_W/T/B)
const CLOSE_S = eval(src.match(/const CLOSE_SX = (\[.*?\]);/)[1]);
const CLOSE_O = eval(src.match(/const CLOSE_O = (\[.*?\]);/)[1]);

// Runs in the page: tap (click) the sliders button or dismiss the panel, sample each rAF.
const sampler = (mode) => new Promise((resolve) => {
  const btn = document.querySelector('.wblock-tc-toolbar .wblock-tc-sponsor-button');
  const menuSel = '.wblock-tc-sponsor-menu';
  const box = (e) => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom].map((v) => +v.toFixed(2)); };
  const isOpen = () => { const m = document.querySelector(menuSel); return m && m.style.display === 'block'; };
  const frames = []; let t0 = null; let clickAt = null;
  const sample = (now) => {
    t0 ??= clickAt;
    const m = document.querySelector(menuSel);
    const ghost = document.querySelector('.ytc-ghost, [class*=ghost]');
    const el = mode === 'close' && ghost ? ghost : m;
    if (el) {
      const cs = getComputedStyle(el);
      const kid = el.children[1] || el.children[0];
      frames.push({ t: +(now - t0).toFixed(1), box: box(el), disp: el.style.display, op: +cs.opacity,
        rx: cs.getPropertyValue('--ytc-rx'), ry: cs.getPropertyValue('--ytc-ry'),
        blur: cs.getPropertyValue('--ytc-blur'), fk: cs.getPropertyValue('--ytc-fk'),
        tf: cs.transform, kidOp: kid ? +getComputedStyle(kid).opacity : null,
        kidFilter: kid ? getComputedStyle(kid).filter : null, anims: el.getAnimations().length });
    }
    if (now - t0 < 650) requestAnimationFrame(sample);
    else resolve({ btn: btn && box(btn), final: m && box(m), frames, dpr: devicePixelRatio,
      R: m && getComputedStyle(m).borderTopLeftRadius, bg: m && getComputedStyle(m).backgroundColor,
      bf: m && (getComputedStyle(m).backdropFilter || getComputedStyle(m).webkitBackdropFilter) });
  };
  const go = () => { requestAnimationFrame(sample); };
  if (mode === 'open') {
    if (isOpen()) { resolve({ error: 'panel already open — close it first' }); return; }
    clickAt = performance.now(); btn.click(); go();
  } else {
    if (!isOpen()) { resolve({ error: 'panel not open' }); return; }
    const scrim = document.querySelector('.ytc-scrim');
    // a whole tap, as a finger would: the scrim dismisses on down and waits for the lift
    if (scrim) { for (const type of ['pointerdown', 'pointerup']) scrim.dispatchEvent(new PointerEvent(type, { bubbles: true, isPrimary: true, pointerType: 'touch' })); }
    else document.body.click();
    clickAt = performance.now(); go();
  }
});

const c = await youtubeTab();
if (process.argv.includes('--dev')) {
  console.log('dev build loaded', await loadDevBuild(c));
  await new Promise((r) => setTimeout(r, 1500));
}
if (mode === 'close' || !process.argv.includes('--dev')) { /* caller set the state */ }
const isOpen = await c.evaluate(`document.querySelector('.wblock-tc-sponsor-menu').style.display === 'block'`);
if (mode === 'open' && isOpen) { await c.evaluate(`(${sampler})('close')`); await new Promise((r) => setTimeout(r, 400)); }
if (mode === 'close' && !isOpen) { await c.evaluate(`(${sampler})('open')`); await new Promise((r) => setTimeout(r, 400)); }
const res = await c.evaluate(`(${sampler})(${JSON.stringify(mode)})`);
if (!process.argv.includes('--keep')) c.close();
if (res.error) { console.error(res.error); process.exit(1); }
if (jsonOut) writeFileSync(jsonOut, JSON.stringify(res, null, 1));

console.log(`button ${res.btn}  final ${res.final}  R ${res.R}  bg ${res.bg}  backdrop ${res.bf}`);
// The sampler's rAF is queued before the script's (the click's microtasks run after this
// evaluation), so the frame in which the morph is created is the sample just before the first
// one that sees animations: that frame paints the morph's t = 0.
const i1 = mode === 'close' ? 1 : res.frames.findIndex((f) => f.disp === 'block' && f.anims > 0);
if (i1 < 1) { console.log('no animated frames seen'); console.log(res.frames.slice(0, 5)); process.exit(1); }
const f0 = res.frames[i1 - 1];
console.log(`frames after the tap (ms): ${res.frames.slice(0, 6).map((f) => f.t + (f.anims ? '*' : '')).join(' ')}`);
console.log(`morph starts in the frame at ${f0.t} ms after the tap (native: the next frame)`);

if (mode === 'open') {
  const [aL, aT, aR, aB] = res.btn, [mL, mT, mR, mB] = res.final, mH = mB - mT;
  const lerp = (t) => { // expected visible box at ms t from OPEN_TRACE ([ms, half-width, top, bottom])
    let i = OPEN_TRACE.findIndex((r) => r[0] >= t); if (i < 0) i = OPEN_TRACE.length - 1;
    const b = OPEN_TRACE[Math.max(0, i - 1)], a = OPEN_TRACE[i];
    const k = a[0] === b[0] ? 1 : (t - b[0]) / (a[0] - b[0]);
    const [ , hw, ft, fb] = b.map((v, j) => v + (a[j] - v) * k);
    const cx = (mL + mR) / 2, w = mR - mL;
    return [cx - hw * w / 2, mT + ft * mH, cx + hw * w / 2, mT + fb * mH];
  };
  // The panel is clipped, not scaled, so its box no longer shows the shape: only the overshoot
  // scale and the clip-path are sampled below (compare shapes with a recording instead).
  console.log('   t(ms)  measured L/T/R/B                 expected L/T/R/B                 maxErr  op   kidOp  blur   fk');
  let worst = 0;
  for (const f of res.frames.filter((f) => f.t > f0.t)) {
    const t = f.t - f0.t; if (t > 470) break;
    const e = lerp(t); const err = Math.max(...f.box.map((v, j) => Math.abs(v - e[j]))); worst = Math.max(worst, err);
    console.log(`${t.toFixed(0).padStart(7)}  ${f.box.map((v) => v.toFixed(1).padStart(6)).join(' ')}   ${e.map((v) => v.toFixed(1).padStart(6)).join(' ')}   ${err.toFixed(1).padStart(5)}  ${f.op.toFixed(2)} ${String(f.kidOp).padStart(5)}  ${f.blur.trim().padStart(6)} ${f.fk.trim()}`);
  }
  const gaps = res.frames.slice(1).map((f, i) => f.t - res.frames[i].t);
  console.log(`worst edge error ${worst.toFixed(1)} pt (from 1 frame after start); frame interval mean ${(gaps.reduce((a, b) => a + b, 0) / gaps.length).toFixed(1)} ms, max ${Math.max(...gaps).toFixed(1)} ms`);
} else {
  console.log('   t(ms)  measured L/T/R/B                    scale  op    expected scale/op');
  const [L, T, R, B] = res.frames[0].box, w = R - L;
  for (const f of res.frames) {
    const t = f.t - f0.t; if (t > 200) break; const k = Math.min(CLOSE_S.length - 1, Math.round(t / (1000 / 60)));
    console.log(`${t.toFixed(0).padStart(7)}  ${f.box.map((v) => v.toFixed(1).padStart(6)).join(' ')}   ${((f.box[2] - f.box[0]) / w).toFixed(3)}  ${f.op.toFixed(2)}   ${CLOSE_S[Math.max(0, k)]} / ${CLOSE_O[Math.max(0, k)]}`);
  }
  const gaps = res.frames.slice(1, 16).map((f, i) => f.t - res.frames[i].t);
  console.log(`frame intervals (ms): ${gaps.map((g) => g.toFixed(0)).join(' ')}`);
}
