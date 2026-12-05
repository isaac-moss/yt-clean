from PIL import Image;import numpy as np,sys
from scipy.ndimage import binary_opening
pts=[float(x.strip().strip(',')) for x in open('pts.txt')]
B=np.asarray(Image.open('f_0001.png').convert('L'),float)
a0,a1=int(sys.argv[1]),int(sys.argv[2])
for i in range(a0,a1):
  M=np.asarray(Image.open('f_%04d.png'%i).convert('L'),float)
  D=np.abs(M-B); d=D>5; d[:200]=False; d[2050:]=False  # player+menu zone only
  d=binary_opening(d,iterations=2); ys,xs=np.where(d)
  if len(xs)<300: print(i,round(pts[i-1],3),'-');continue
  x0,x1=np.percentile(xs,[0.3,99.7]);y0,y1=np.percentile(ys,[0.3,99.7])
  print(i,round(pts[i-1],4),'L',round(x0/3,1),'R',round(x1/3,1),'T',round(y0/3,1),'B',round(y1/3,1),'n',len(xs),'meanD',round(D[d].mean(),1))
