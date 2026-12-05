#!/bin/zsh
# Record the iPhone while the panel opens and closes (triggered over Web Inspector).
# usage: tools/capture.sh out.mov [--dev]
# Needs: ios_webkit_debug_proxy on :9222, the phone on USB on a YouTube watch page.
set -e
cd "${0:A:h}/.."
out=$1; log=${out%.mov}.log
[[ " $* " == *" --dev "* ]] && node tools/trace_panel.mjs close --dev >/dev/null 2>&1
node tools/cdp_eval.mjs "(() => { const m = document.querySelector('.wblock-tc-sponsor-menu'); if (m.style.display === 'block') { const s = document.querySelector('.ytc-scrim'); for (const t of ['pointerdown','pointerup']) s.dispatchEvent(new PointerEvent(t, {bubbles:true,isPrimary:true,pointerType:'touch'})); } return 1; })()" >/dev/null
sleep 0.8
tools/record_iphone $out 5 iPhone > $log 2>&1 &
rec=$!
for i in {1..60}; do grep -q REC_START $log 2>/dev/null && break; sleep 0.1; done
sleep 0.7
node tools/trace_panel.mjs open | grep -E 'frames after' || true
sleep 1.6
node tools/trace_panel.mjs close | grep -E 'frames after' || true
wait $rec
cat $log
