# Per-frame size and corner roundness of a menu while it opens, from a screen recording.
# usage: python3 tools/open_shape.py rec.mov REF_FRAME FIRST LAST CX CY
#   REF_FRAME: last frame before the tap; CX CY: a point (pt) that is inside the menu in every
#   frame (e.g. just below the button). Prints per frame: box (pt), w x h, and the effective
#   corner radius of each corner from the 45-degree inset: r = inset / (1 - 1/sqrt 2), plus r
#   as a fraction of min(w, h).
import subprocess, sys, numpy as np
from scipy import ndimage
S = 3
import os
OPEN_IT = os.environ.get('OPEN_IT', '2')
TH = float(os.environ.get('TH', '24'))
path, ref, a, b, cx, cy = sys.argv[1], int(sys.argv[2]), int(sys.argv[3]), int(sys.argv[4]), float(sys.argv[5]), float(sys.argv[6])
def frames(lo, hi):
    out = subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-vf', f"select='between(n\\,{lo}\\,{hi})'", '-fps_mode', 'passthrough', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], capture_output=True).stdout
    return np.frombuffer(out, np.uint8).reshape(-1, 2622, 1206, 3).astype(np.int16)
R = frames(ref, ref)[0]
F = frames(a, b)
pts = [float(x) for x in subprocess.run(['ffprobe', '-v', 'error', '-select_streams', 'v', '-show_entries', 'frame=pts_time', '-of', 'csv=p=0', path], capture_output=True, text=True).stdout.split()]
t0 = pts[a]
for k, M in enumerate(F):
    D = ndimage.uniform_filter(np.abs(M - R).sum(2).astype(float), 5)
    m = D > TH
    m = ndimage.binary_opening(m, iterations=int(OPEN_IT))
    lab, n = ndimage.label(m)
    l = lab[int(cy * S), int(cx * S)]
    if l == 0: print(f'{a+k} {1000*(pts[a+k]-t0):6.0f}ms  -'); continue
    m = ndimage.binary_fill_holes(lab == l)
    ys, xs = np.where(m)
    x0, x1, y0, y1 = xs.min(), xs.max(), ys.min(), ys.max()
    w, h = (x1 - x0) / S, (y1 - y0) / S
    rs = []
    for (sx, sy, dx, dy) in [(x0, y0, 1, 1), (x1, y0, -1, 1), (x0, y1, 1, -1), (x1, y1, -1, -1)]:
        # walk the diagonal from the box corner inwards to the first menu pixel
        t = 0
        while t < min(w, h) * S / 2 and not m[int(sy + dy * t), int(sx + dx * t)]: t += 1
        rs.append(t / S / (1 - 1 / np.sqrt(2)))
    rmin = min(w, h)
    print(f'{a+k} {1000*(pts[a+k]-t0):6.0f}ms  box L{x0/S:6.1f} T{y0/S:6.1f} R{x1/S:6.1f} B{y1/S:6.1f} c({(x0+x1)/2/S:5.1f},{(y0+y1)/2/S:5.1f})  {w:6.1f} x {h:6.1f}  r tl/tr/bl/br {" ".join(f"{r:5.1f}" for r in rs)}  r/min {np.median(rs)/rmin:.2f}')
