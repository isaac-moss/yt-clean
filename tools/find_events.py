# List moments where a menu appears/disappears in a screen recording.
# usage: python3 tools/find_events.py rec.mov   (prints frame index, pts, change score)
# Decodes at quarter size in grey; a frame is "busy" when it differs from the one before.
import subprocess, sys, numpy as np
path = sys.argv[1]
W, H = 1206 // 6, 2622 // 6
pts = [float(x) for x in subprocess.run(['ffprobe', '-v', 'error', '-select_streams', 'v', '-show_entries', 'frame=pts_time', '-of', 'csv=p=0', path], capture_output=True, text=True).stdout.split()]
p = subprocess.Popen(['ffmpeg', '-v', 'error', '-i', path, '-fps_mode', 'passthrough', '-vf', f'scale={W}:{H}', '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], stdout=subprocess.PIPE)
prev = None; scores = []
while True:
    b = p.stdout.read(W * H)
    if len(b) < W * H: break
    f = np.frombuffer(b, np.uint8).astype(np.int16)
    scores.append(0.0 if prev is None else float(np.abs(f - prev).mean()))
    prev = f
s = np.array(scores)
busy = s > max(1.0, np.percentile(s, 60) * 3)
i = 0
while i < len(s):
    if busy[i]:
        j = i
        while j + 1 < len(s) and (busy[j + 1] or (j + 2 < len(s) and busy[j + 2])): j += 1
        print(f'frames {i}-{j}  t={pts[i]:.3f}-{pts[j]:.3f}s  peak={s[i:j+1].max():.1f}')
        i = j + 1
    else: i += 1
