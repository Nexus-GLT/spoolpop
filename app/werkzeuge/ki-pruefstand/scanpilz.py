# Erzeugt einen "gescannten" Pilz als OBJ mit Eckfarben (Rauschen wie bei einem Scan)
import math, random
random.seed(3)
V=[];F=[]
def ring(r,z,n): return [(r*math.cos(2*math.pi*i/n), r*math.sin(2*math.pi*i/n), z) for i in range(n)]
N=64
def farbe(x,y,z):
    if z>28:  # Hut
        # weiße Punkte
        for (px,py,pz) in [(10,0,44),(-12,6,42),(0,-14,40),(6,14,41),(-6,-8,47)]:
            if (x-px)**2+(y-py)**2+(z-pz)**2<16: return (0.95,0.95,0.93)
        return (0.80,0.12,0.10)
    return (0.93,0.89,0.78)
def add(p):
    c=farbe(*p); c=tuple(min(1,max(0,v+random.uniform(-0.06,0.06))) for v in c)
    V.append((p,c)); return len(V)
rings=[]
# Stiel 0..30
for k in range(16):
    z=30*k/15; rings.append([add(p) for p in ring(8,z,N)])
# Hut: Unterseite Ring r 8..25 bei z=28/30, dann Kuppel
for k in range(1,10):
    r=8+17*k/9; rings.append([add(p) for p in ring(r,30,N)])
for k in range(1,24):
    t=k/24*math.pi/2; r=25*math.cos(t); z=30+20*math.sin(t)
    rings.append([add(p) for p in ring(max(r,0.5),z,N)])
for a,b in zip(rings,rings[1:]):
    for i in range(N):
        j=(i+1)%N; F.append((a[i],a[j],b[j])); F.append((a[i],b[j],b[i]))
spitze=add((0,0,50)); top=rings[-1]
for i in range(N): F.append((top[i],top[(i+1)%N],spitze))
boden=add((0,0,0)); b0=rings[0]
for i in range(N): F.append((b0[(i+1)%N],b0[i],boden))
with open(__import__('os').environ.get('PRUEF_ORDNER','/tmp/pruef')+'/scanpilz.obj','w') as f:
    for (p,c) in V: f.write('v %.3f %.3f %.3f %.3f %.3f %.3f\n'%(p[0],p[1],p[2],*c))
    for t in F: f.write('f %d %d %d\n'%t)
print(len(V),len(F))
