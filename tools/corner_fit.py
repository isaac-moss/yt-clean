# Fit a menu's corner shape from a screen recording.
# usage: python3 tools/corner_fit.py rec.mov REF_FRAME MENU_FRAME [cx cy] [--out prefix]
#   REF_FRAME: a frame without the menu (same scene); MENU_FRAME: menu fully open and settled.
#   cx cy: a point inside the menu, in pt (default: centre of the biggest changed region).
# Prints the menu box (pt) and, per corner, the best circle radius and the best Apple
# continuous-corner radius with their RMS errors (px at 3x). Saves zoomed corner crops with
# both fits drawn (red = circle, green = continuous) to <prefix>_<corner>.png.
import subprocess, sys, numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage

S = 3
def frame(path, n):
    out = subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-vf', f'select=eq(n\\,{n})', '-fps_mode', 'passthrough', '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], capture_output=True).stdout
    return np.frombuffer(out, np.uint8).reshape(2622, 1206, 3).astype(float)

args = [a for a in sys.argv[1:] if not a.startswith('--')]
out = sys.argv[sys.argv.index('--out') + 1] if '--out' in sys.argv else '/tmp/corner'
if '--out' in sys.argv: args.remove(out)
path, ref_n, menu_n = args[0], int(args[1]), int(args[2])
B, M = frame(path, ref_n), frame(path, menu_n)
D = np.abs(M - B).sum(2)
mask = ndimage.binary_opening(ndimage.gaussian_filter(D, 1.5) > 18, iterations=3)
mask = ndimage.binary_fill_holes(ndimage.binary_closing(mask, iterations=6))
lab, n = ndimage.label(mask)
if len(args) >= 5:
    k = lab[int(float(args[4]) * S), int(float(args[3]) * S)]
else:
    k = 1 + np.argmax(ndimage.sum(mask, lab, range(1, n + 1)))
m = lab == k
ys, xs = np.where(m)
x0, x1, y0, y1 = xs.min(), xs.max() + 1, ys.min(), ys.max() + 1
print(f'menu box pt: L {x0/S:.1f} T {y0/S:.1f} R {x1/S:.1f} B {y1/S:.1f}  ({(x1-x0)/S:.1f} x {(y1-y0)/S:.1f})')

# Sub-pixel edge: along each row near a corner, the edge is where the smoothed mask crosses 0.5.
soft = ndimage.gaussian_filter(m.astype(float), 0.8)
def edge_profile(corner, span):
    # returns (d, inset): d = distance from the corner along the vertical edge (px),
    # inset = how far the outline is from the vertical side at that row (px)
    pts = []
    for d in range(0, span):
        y = (y0 + d) if corner[0] == 't' else (y1 - 1 - d)
        row = soft[y]
        if corner[1] == 'l':
            xs_ = np.arange(x0 - 4, x0 + span)
            v = row[xs_]; i = np.argmax(v >= 0.5)
            if v[i] < 0.5 or i == 0: continue
            xe = xs_[i - 1] + (0.5 - v[i - 1]) / (v[i] - v[i - 1])
            pts.append((d + 0.5, xe - (x0 - 0.5)))
        else:
            xs_ = np.arange(x1 + 3, x1 - span, -1)
            v = row[xs_]; i = np.argmax(v >= 0.5)
            if v[i] < 0.5 or i == 0: continue
            xe = xs_[i - 1] - (0.5 - v[i - 1]) / (v[i] - v[i - 1])
            pts.append((d + 0.5, (x1 - 0.5) - xe))
    return np.array(pts)

def circle_inset(d, r):
    d = np.asarray(d, float); t = np.clip(r - d, 0, None)
    return np.where(d < r, r - np.sqrt(np.clip(r * r - t * t, 0, None)), 0.0)

# Apple's continuous corner (UIBezierPath roundedRect, iOS 7+), in units of r, measured from
# the corner: (along the top edge, down the side). Three cubics from (1.528665, 0) to (0, 1.528665).
SEGS = [((1.52866483, 0), (1.08849296, 0), (0.86840694, 0), (0.63149399, 0.07491100)),
        ((0.63149399, 0.07491100), (0.37282392, 0.16905899), (0.16905899, 0.37282392), (0.07491100, 0.63149399)),
        ((0.07491100, 0.63149399), (0, 0.86840694), (0, 1.08849296), (0, 1.52866483))]
def cont_curve(r, n=200):
    P = []
    for p0, p1, p2, p3 in SEGS:
        t = np.linspace(0, 1, n)[:, None]
        p = (1-t)**3*np.array(p0) + 3*(1-t)**2*t*np.array(p1) + 3*(1-t)*t**2*np.array(p2) + t**3*np.array(p3)
        P.append(p)
    P = np.vstack(P) * r  # columns: (inset from the side, distance down from the top)
    return P
def cont_inset(d, r):
    P = cont_curve(r); order = np.argsort(P[:, 1])
    return np.interp(d, P[order, 1], P[order, 0], left=P[order, 0][0], right=0.0)

span = int(70 * S)
results = {}
for corner in ['tl', 'tr', 'bl', 'br']:
    pr = edge_profile(corner, span)
    if len(pr) < 20: print(corner, 'no profile'); continue
    d, ins = pr[:, 0], pr[:, 1]
    def fit(model):
        best = None
        for r in np.arange(10, 70, 0.1) * S:
            e = np.sqrt(np.mean((model(d, r) - ins) ** 2))
            if best is None or e < best[1]: best = (r, e)
        return best
    rc, ec = fit(circle_inset); rk, ek = fit(cont_inset)
    results[corner] = (rc / S, ec, rk / S, ek)
    print(f'{corner}: circle r={rc/S:.1f}pt rms={ec:.2f}px   continuous r={rk/S:.1f}pt rms={ek:.2f}px   (inset at the corner row {ins[0]/S:.1f}pt)')
    # zoomed crop with both fits
    Z = 6; size = span
    if corner == 'tl': cx, cy = x0, y0
    elif corner == 'tr': cx, cy = x1 - size, y0
    elif corner == 'bl': cx, cy = x0, y1 - size
    else: cx, cy = x1 - size, y1 - size
    crop = Image.fromarray(M[cy:cy + size, cx:cx + size].astype(np.uint8)).resize((size * Z // 2, size * Z // 2), Image.LANCZOS)
    dr = ImageDraw.Draw(crop); sc = Z / 2
    def to_xy(dd, ii):
        x = (x0 - 0.5 + ii) if corner[1] == 'l' else (x1 - 0.5 - ii)
        y = (y0 + dd) if corner[0] == 't' else (y1 - dd)
        return ((x - cx) * sc, (y - cy) * sc)
    dd = np.linspace(0, size, 300)
    for model, r, col in [(circle_inset, rc, (255, 60, 60)), (cont_inset, rk, (60, 255, 90))]:
        pts = [to_xy(a, b) for a, b in zip(dd, model(dd, r))]
        dr.line(pts, fill=col, width=1)
    crop.save(f'{out}_{corner}.png')
