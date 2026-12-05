# Trace one corner of a menu from a single frame by following its strongest edge.
# usage: python3 tools/corner_trace.py frame.png CORNER RIGHT_OR_LEFT_X TOP_OR_BOTTOM_Y [--crop out.png]
#   CORNER tl|tr|bl|br; x/y: rough position (pt) of the side edge and the top/bottom edge.
# Prints the side and top edges found (pt), and fits a circle and Apple's continuous corner.
import sys, numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage
S = 3
path, corner, ex, ey = sys.argv[1], sys.argv[2], float(sys.argv[3]) * S, float(sys.argv[4]) * S
I = np.asarray(Image.open(path).convert('L'), float)
# put the corner in a canonical orientation: top-right (flip as needed)
if corner[1] == 'l': I = I[:, ::-1]; ex = I.shape[1] - 1 - ex
if corner[0] == 'b': I = I[::-1, :]; ey = I.shape[0] - 1 - ey
G = ndimage.gaussian_filter(I, 1.0)
gx = ndimage.sobel(G, 1); gy = ndimage.sobel(G, 0)
W = int(80 * S)
def peak(v, i):  # sub-pixel parabola peak around i
    if 0 < i < len(v) - 1:
        a, b, c = v[i - 1], v[i], v[i + 1]; den = a - 2 * b + c
        return i + (0.5 * (a - c) / den if den != 0 else 0)
    return float(i)
# straight side: median over rows well below the corner
xs = []
for y in range(int(ey + W), int(ey + W + 60)):
    row = np.abs(gx[y, int(ex - 15):int(ex + 15)]); xs.append(ex - 15 + peak(row, int(np.argmax(row))))
X = float(np.median(xs))
ys = []
for x in range(int(X - W - 60), int(X - W)):
    col = np.abs(gy[int(ey - 15):int(ey + 15), x]); ys.append(ey - 15 + peak(col, int(np.argmax(col))))
Y = float(np.median(ys))
print(f'side edge x={X/S:.2f}pt  top edge y={Y/S:.2f}pt')
def outermost(v, from_end, th=6.0):
    # the first clear local maximum met when coming in from outside the menu (ignores
    # content inside it: switches, hairlines, text)
    idx = range(len(v) - 2, 0, -1) if from_end else range(1, len(v) - 1)
    for i in idx:
        if v[i] > th and v[i] >= v[i - 1] and v[i] >= v[i + 1]: return i
    return None
pts = []  # (d along side from the top edge, inset from side) in px
for y in range(int(Y) + 1, int(Y + W)):
    lo, hi = int(X - W), int(X + 4)
    row = np.abs(gx[y, lo:hi]); i = outermost(row, from_end=True)
    if i is not None: pts.append((y - Y, X - (lo + peak(row, i))))
for x in range(int(X - W), int(X)):
    lo, hi = int(Y - 4), int(Y + W)
    col = np.abs(gy[lo:hi, x]); i = outermost(col, from_end=False)
    if i is not None: pts.append(((lo + peak(col, i)) - Y, X - x))
# For column samples the roles swap: column gives (depth, inset)=(y-Y, X-x) → store mirrored
P = np.array(pts)
# keep the near-diagonal part where both directions are well-defined, and use symmetry:
# a point (d, s) and (s, d) lie on the same symmetric corner.
P = np.vstack([P, P[:, ::-1]])
P = P[(P[:, 0] < W * 0.95) & (P[:, 1] < W * 0.95)]
def circle_pts(r, n=400):
    t = np.linspace(0, np.pi / 2, n); return np.c_[r - r * np.sin(t), r - r * np.cos(t)]
SEGS = [((1.52866483, 0), (1.08849296, 0), (0.86840694, 0), (0.63149399, 0.07491100)),
        ((0.63149399, 0.07491100), (0.37282392, 0.16905899), (0.16905899, 0.37282392), (0.07491100, 0.63149399)),
        ((0.07491100, 0.63149399), (0, 0.86840694), (0, 1.08849296), (0, 1.52866483))]
def cont_pts(r, n=150):
    out = []
    for p0, p1, p2, p3 in SEGS:
        t = np.linspace(0, 1, n)[:, None]
        out.append((1-t)**3*np.array(p0) + 3*(1-t)**2*t*np.array(p1) + 3*(1-t)*t**2*np.array(p2) + t**3*np.array(p3))
    return np.vstack(out) * r
def dist(curve, P):
    # distance of each traced point to the model curve (plus the straight edges beyond it)
    ext = np.max(curve[:, 0])
    extra = np.r_[np.c_[np.linspace(ext, W, 100), np.zeros(100)], np.c_[np.zeros(100), np.linspace(ext, W, 100)]]
    C = np.vstack([curve, extra])
    d = np.sqrt(((P[:, None, :] - C[None, :, :]) ** 2).sum(2)).min(1)
    return d
# only the curved region matters: points with both coordinates > 0.5 px
Pc = P[(P[:, 0] > 1) & (P[:, 1] > 1)]
if '--profile' in sys.argv:
    # inset from the side (pt) at each distance from the top edge (pt), median of traced points
    prof = {}
    for d in np.arange(0, 60.5, 1.0):
        sel = np.abs(P[:, 0] / S - d) < 0.5
        prof[float(d)] = float(np.median(P[sel, 1]) / S) if sel.sum() >= 2 else None
    import json; open(sys.argv[sys.argv.index('--profile') + 1], 'w').write(json.dumps(prof))
res = {}
for name, fn in [('circle', circle_pts), ('continuous', cont_pts)]:
    best = None
    for r in np.arange(15, 60, 0.25) * S:
        e = np.sqrt(np.mean(dist(fn(r), Pc) ** 2))
        if best is None or e < best[1]: best = (r, e)
    res[name] = best
    print(f'{name:10s} r={best[0]/S:.2f}pt  rms={best[1]:.2f}px  (curve starts {(best[0] if name=="circle" else best[0]*1.52866)/S:.1f}pt from the corner)')
if '--crop' in sys.argv:
    out = sys.argv[sys.argv.index('--crop') + 1]
    Z = 4; x0, y0 = int(X - W), int(Y - 10)
    im = Image.fromarray(np.clip(I[y0:y0 + W + 10, x0:x0 + W + 10], 0, 255).astype(np.uint8)).convert('RGB').resize(((W + 10) * Z, (W + 10) * Z), Image.LANCZOS)
    dr = ImageDraw.Draw(im)
    for (dd, ss) in P:
        cx, cy = (X - ss - x0) * Z, (Y + dd - y0) * Z; dr.point((cx, cy), fill=(255, 255, 0))
    for name, col in [('circle', (255, 60, 60)), ('continuous', (60, 255, 90))]:
        r = res[name][0]; C = circle_pts(r) if name == 'circle' else cont_pts(r)
        dr.line([((X - s - x0) * Z, (Y + d - y0) * Z) for d, s in C], fill=col, width=2)
    im.save(out)
