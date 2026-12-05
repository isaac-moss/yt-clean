// Record WebKit's Timeline while the SponsorBlock panel opens, and sum time by record type for
// the first frames after the tap. usage: node tools/timeline_open.mjs [--dev]
import { youtubeTab, loadDevBuild } from './cdp_eval.mjs';
const c = await youtubeTab();
if (process.argv.includes('--dev')) { await loadDevBuild(c); await new Promise((r) => setTimeout(r, 1500)); }
const isOpen = () => c.evaluate(`document.querySelector('.wblock-tc-sponsor-menu').style.display === 'block'`);
if (await isOpen()) {
  await c.evaluate(`(() => { const s = document.querySelector('.ytc-scrim'); for (const t of ['pointerdown','pointerup']) s.dispatchEvent(new PointerEvent(t, {bubbles:true, isPrimary:true, pointerType:'touch'})); })()`);
  await new Promise((r) => setTimeout(r, 600));
}
const recs = [];
c.on((m) => { if (m.method === 'Timeline.eventRecorded') recs.push(m.params.record); });
await c.send('Timeline.enable');
await c.send('Timeline.setInstruments', { instruments: ['Timeline'] }).catch(() => {});
await c.send('Timeline.start', { maxCallStackDepth: 0 });
await new Promise((r) => setTimeout(r, 300));
const tap = await c.evaluate(`(() => { const t = performance.now(); document.querySelector('.wblock-tc-toolbar .wblock-tc-sponsor-button').click(); return t; })()`);
await new Promise((r) => setTimeout(r, 900));
await c.send('Timeline.stop');
await new Promise((r) => setTimeout(r, 300));
c.close();

// flatten, keep time relative to the tap (Timeline times are seconds since the page's time origin)
const flat = []; const walk = (r, d) => { flat.push({ ...r, depth: d }); (r.children || []).forEach((ch) => walk(ch, d + 1)); };
recs.forEach((r) => walk(r, 0));
// Timeline's clock is offset from performance.now(), so align on the click's dispatch
const click = flat.filter((r) => r.type === 'EventDispatch' && r.data && r.data.type === 'click').sort((a, b) => a.startTime - b.startTime)[0];
const t0 = click ? click.startTime : tap / 1000;
const rows = flat.filter((r) => r.startTime != null && r.startTime >= t0 - 0.002 && r.startTime < t0 + 0.09)
  .sort((a, b) => a.startTime - b.startTime)
  .map((r) => ({ type: r.type, d: r.depth, at: (r.startTime - t0) * 1000, dur: ((r.endTime ?? r.startTime) - r.startTime) * 1000, data: r.data }));
for (const r of rows) {
  if (r.dur < 0.3 && !/RenderingFrame|Composite|Paint|Layout|Style/.test(r.type)) continue;
  const extra = r.type === 'Paint' && r.data ? ` ${JSON.stringify(r.data.clip || r.data).slice(0, 60)}` : r.type === 'FunctionCall' || r.type === 'EventDispatch' ? ` ${JSON.stringify(r.data).slice(0, 60)}` : '';
  console.log(`${r.at.toFixed(1).padStart(7)} ms  ${'  '.repeat(r.d)}${r.type} ${r.dur.toFixed(1)} ms${extra}`);
}
console.log('records total', flat.length);
