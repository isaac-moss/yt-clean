#!/bin/zsh
# Does our button capsule show and hide with Safari's own controls? Drives the real pointer
# through a set of cases on the Mac YouTube tab and probes the screen (Safari window only).
# needs: tools/mac_eval.sh working, Terminal allowed to post mouse events, /tmp helpers built.
cd "${0:A:h}/.."
S=${SCRATCH:?set SCRATCH to the scratchpad dir holding move, click, venv}
PY=$S/venv/bin/python
win() { $S/winid | awk '/YouTube/{print $1; exit}'; }
probe() { # prints "safari=<0/1> ours=<0/1>": icons standing out from the glass around them
  screencapture -x -R 0,39,911,1006 $S/probe.png
  $PY -I - "$S/probe.png" "$S/probe_masks.npz" <<'PY'
import sys; from PIL import Image; import numpy as np
a=np.asarray(Image.open(sys.argv[1]).convert('L')).astype(float); M=np.load(sys.argv[2])
out=[]
for k in ('safari','ours'):
    c=a[M[k+'_icon']].mean()-a[M[k+'_ring']].mean(); out.append(f"{k}={'1' if c>45 else '0'}({c:.0f})")
print(' '.join(out))
PY
}
masks() { # build icon/ring masks from a frame where both are showing (call while paused, pointer on video)
  local r; r=$(tools/mac_eval.sh '(() => { const b = document.querySelector(".wblock-tc-toolbar").getBoundingClientRect(); return [b.x, b.y, b.width, b.height].map(Math.round); })()' | tr -d '[]')
  screencapture -x -R 0,39,911,1006 $S/probe_base.png
  $PY -I - "$S/probe_base.png" "$r" "$S/probe_masks.npz" <<'PY'
import sys; from PIL import Image; import numpy as np
from scipy import ndimage
a=np.asarray(Image.open(sys.argv[1]).convert('L')).astype(float)
x,y,w,h=[int(v) for v in sys.argv[2].split(',')]
def mk(y0,y1,x0,x1):
    reg=np.zeros(a.shape,bool); reg[y0:y1,x0:x1]=True
    icon=reg&(a>235); ring=reg&ndimage.binary_dilation(icon,iterations=6)&~ndimage.binary_dilation(icon,iterations=2)
    return icon,ring
si,sr=mk(304,396,12,176); oi,orr=mk((y+90)*2+8,(y+90+h)*2-8,x*2+8,(x+w)*2-8)
np.savez(sys.argv[3],safari_icon=si,safari_ring=sr,ours_icon=oi,ours_ring=orr)
print('masks: safari icon px', si.sum(), 'ours icon px', oi.sum())
PY
}
at() { sleep $1; print -n "    +$1s  "; probe; }
play() { tools/mac_eval.sh "(document.querySelector('video').$1(), 1)" >/dev/null; }
pt() { $S/move $1 $2; }
Y0=129   # page origin on screen (window y 39 + 90 pt of toolbar)
VC=(455 $((Y0+260)))
ours_js() { tools/mac_eval.sh 'document.documentElement.classList.contains("ytc-ui-on") ? 1 : 0'; }
at() { sleep $1; print -n "    +$1s  "; probe | tr '\n' ' '; echo " ui-on=$(ours_js)"; }
osascript -e 'tell application "Safari" to activate'
SB=($(tools/mac_eval.sh '(() => { const b = document.querySelector(".wblock-tc-toolbar .wblock-tc-sponsor-button").getBoundingClientRect(); return [Math.round(b.x + b.width/2), Math.round(b.y + b.height/2)]; })()' | tr -d '[]' | tr ',' ' '))
SB[2]=$((SB[2]+Y0))
VR=($(tools/mac_eval.sh '(() => { const r = document.querySelector("video").getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)]; })()' | tr -d '[]' | tr ',' ' '))
VT=$((VR[2]+Y0)); VB=$((VR[4]+Y0))
closemenus() { tools/mac_eval.sh '(() => { const m = document.querySelector(".wblock-tc-sponsor-menu"); if (m && m.style.display === "block") document.querySelector(".wblock-tc-toolbar .wblock-tc-sponsor-button").click(); document.querySelectorAll(".ytc-scrim").forEach(e => e.remove()); return 1; })()' >/dev/null; }
closemenus; sleep 0.4
play pause; pt $VC; sleep 0.3; pt $((VC[1]+6)) $((VC[2]+3)); sleep 0.5; masks
reset() { closemenus; play play; pt 300 $((VT+150)); sleep 0.15; pt 320 $((VT+160)); sleep 0.6; echo "$1"; }
reset "A rest on the video (off-centre)";            at 1; at 3.4
reset "A2 rest at the video's centre";                pt $VC; at 1; at 3.4
reset "B onto our capsule";                           pt $SB[1] $SB[2]; at 0.3; at 4.5
reset "C onto Safari's bottom bar";                   pt 200 $((VB-29)); at 0.3; at 4.5
reset "C2 bottom bar, then back onto the video";      pt 200 $((VB-29)); sleep 0.5; pt 320 $((VT+160)); at 0.3; at 4.4
reset "D onto Safari's volume capsule";               pt 800 $((VT+29)); at 0.3; at 4.5
reset "D2 volume capsule, then out below the video";  pt 800 $((VT+29)); sleep 0.5; pt 455 $((VB+130)); at 0.3; at 4.4
reset "D3 top-left capsule, then out below";          pt 40 $((VT+29)); sleep 0.5; pt 455 $((VB+130)); at 0.3; at 4.4
reset "E out below the video, in the page";           pt 455 $((VB+130)); at 0.3
reset "F out of the window";                          pt 1400 500; at 0.3
reset "G pointer on video, pause from script";        play pause; at 0.4; at 4.6
reset "H pointer out, play from script";              pt 1400 500; sleep 0.4; play pause; sleep 0.4; play play; at 0.4; at 4.4
reset "I pointer out, seek from script";              pt 1400 500; sleep 0.4; tools/mac_eval.sh '(document.querySelector("video").currentTime += 10, 1)' >/dev/null; at 0.4
play pause
