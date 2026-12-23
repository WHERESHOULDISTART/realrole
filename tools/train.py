#!/usr/bin/env python3
"""Rebuilds extension/src/model.js, the scam wording model. Needs numpy.

    python3 tools/train.py fake_job_postings.csv

The CSV is EMSCAD (public domain): 17,880 ads, 866 labelled fraudulent, from
huggingface.co/datasets/victor/real-or-fake-fake-jobposting-prediction.
Live postings from known employers are added as honest examples, so results
shift a little as those boards change.

Many EMSCAD scams are near-copies. Ads that share text are grouped, and a group
never spans the training, validation and test splits. A plain random split
would report far better numbers than users would see.
"""
import collections, concurrent.futures as cf, csv, html, json, os, random, re, runpy, sys, unicodedata
import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# --- Data and splits ---
cal=runpy.run_path(os.path.join(ROOT,'tools/calibrate.py'),run_name='lib')
extra="sweetgreen warbyparker peloton affirm duolingo lyft doordashusa mozilla khanacademy chime robinhood asana dropbox pinterest elastic mongodb datadog anthropic brex gusto toast flexport samsara scaleai verkada waymo spacex andurilindustries faire glossier okta twilio zscaler roblox oscar everlane allbirds nuro wikimedia buzzfeed vox voxmedia nytimes squarespace hellofresh gopuff onemedical zocdoc cerebral headway omadahealth carbonhealth springhealth66 betterment sofi marqeta carvana opendoor compass".split()
items=cal['BOARDS']+[('greenhouse',b) for b in extra]
with cf.ThreadPoolExecutor(10) as ex: L=list(ex.map(cal['load'],items))
modern=[]
for b,js,e in L:
    for t,l,a,x in js: modern.append(dict(src='modern',group='m:'+b,y=0,title=t,company=b,location=l,at=a,text=x[:30000]))
print('modern',len(modern),'employers',len({m['group'] for m in modern}))
csv.field_size_limit(10**9)
def fix(t):
    t=html.unescape(html.unescape(t or ''))
    t=re.sub(r'#(?:URL|EMAIL|PHONE)_[0-9a-f]+#',' ',t)
    t=re.sub(r'(?<=[a-z.!?:;)])(?=[A-Z][a-z])','\n',t)
    return t.replace('\xa0',' ')
rows=list(csv.DictReader(open(sys.argv[1],encoding='utf-8')))
par=list(range(len(rows)))
def find(i):
    while par[i]!=i: par[i]=par[par[i]]; i=par[i]
    return i
seen={}
norm=lambda s:re.sub(r'\W+','',s.lower())
for i,r in enumerate(rows):
    ks=[]
    d=norm(r['description']);p=norm(r['company_profile'])
    if len(d)>40: ks+=['d'+d[:90],'e'+d[-90:]]
    if len(p)>30: ks.append('p'+p[:70])
    q=norm(r['requirements']); 
    if len(q)>60: ks.append('q'+q[:90])
    for k in ks:
        if k in seen: par[find(i)]=find(seen[k])
        else: seen[k]=i
data=[]
for i,r in enumerate(rows):
    data.append(dict(src='emscad',group='e:%d'%find(i),y=int(r['fraudulent']),title=fix(r['title']),company='X',location=r['location'],at=None,text='\n'.join(fix(r[k]) for k in('company_profile','description','requirements','benefits') if r[k])))
g=collections.Counter(d['group'] for d in data if d['y']);print('fraud groups',len(g),g.most_common(5))
allg=collections.Counter(d['group'] for d in data);print('groups',len(allg),allg.most_common(3))
data+=modern
rng=random.Random(7)
fg=sorted({d['group'] for d in data if d['y']});og=sorted({d['group'] for d in data}-set(fg))
split={}
for G in(fg,og):
    rng.shuffle(G)
    for i,x in enumerate(G): split[x]='test' if i%4==0 else 'val' if i%4==1 and i%8==1 else 'train'
for d in data: d['split']=split[d['group']]
print(collections.Counter((d['split'],d['src'],d['y']) for d in data))
D=data

# --- Features (must match textModel in rules.js) ---
def toks(t):
    t=unicodedata.normalize('NFKD',t[:30000]).lower(); t=re.sub(r"['\u2019\u0300-\u036f]",'',t)
    return re.findall(r'[a-z]{2,}',t)
def feats(title,text):
    a=toks(title);b=toks(text);s=set(b)
    s.update(x+' '+y for x,y in zip(b,b[1:])); s.update('t:'+x for x in a)
    n=len(b); s.add('len:'+('0' if n<40 else '1' if n<100 else '2' if n<200 else '3' if n<400 else '4'))
    return s
F=[feats(d['title'],d['text']) for d in D]
tr=[i for i,d in enumerate(D) if d['split']=='train']
gp=collections.defaultdict(set);gn=collections.defaultdict(set)
for i in tr:
    G=gp if D[i]['y'] else gn; g=D[i]['group']
    for f in F[i]: G[f].add(g)
P=len({D[i]['group'] for i in tr if D[i]['y']});N=len({D[i]['group'] for i in tr if not D[i]['y']})
sc=[]
for f in set(gp)|{k for k,v in gn.items() if len(v)>=40}:
    p=len(gp.get(f,()));n=len(gn.get(f,()))
    if p<6 and n<40: continue
    a,b=(p+.5)/(P+1),(n+.5)/(N+1)
    sc.append((abs(np.log(a/b))*np.sqrt(min(p+1,60)/60+min(n,300)/900),f))
sc.sort(reverse=True); V=[f for _,f in sc[:3000]]; ix={f:i for i,f in enumerate(V)}
X=np.zeros((len(D),len(V)),np.float32)
for i,s in enumerate(F):
    for f in s:
        j=ix.get(f)
        if j is not None: X[i,j]=1
print(X.shape,P,N,V[:40])

# --- Logistic regression ---
lam=0.006  # best of nine settings on the validation split
y=np.array([d['y'] for d in D],np.float32);sp=np.array([d['split'] for d in D]);src=np.array([d['src'] for d in D])
c=collections.Counter(d['group'] for d in D);w=np.array([c[d['group']]**-.5 for d in D],np.float32)
w[y==1]*=3
tr=sp=='train';A=X[tr];Y=y[tr];W=w[tr]/w[tr].sum()
th=np.zeros(A.shape[1],np.float32);b=-3.;m=np.zeros_like(th);v=np.zeros_like(th);mb=vb=0
for t in range(1,401):
    p=1/(1+np.exp(-(A@th+b)));r=W*(p-Y);g=A.T@r+lam*th;gb=r.sum()
    m=.9*m+.1*g;v=.999*v+.001*g*g;mb=.9*mb+.1*gb;vb=.999*vb+.001*gb*gb;lr=.05 if t<250 else .01
    th-=lr*(m/(1-.9**t))/(np.sqrt(v/(1-.999**t))+1e-8);b-=lr*(mb/(1-.9**t))/(np.sqrt(vb/(1-.999**t))+1e-8)
z=X@th+b;bias=b
def auc(s,y):
    o=s.argsort();r=np.empty(len(s));r[o]=np.arange(1,len(s)+1);n=y.sum();return (r[y==1].sum()-n*(n+1)/2)/(n*(len(y)-n))
q=sp=='val';zq=z[q];yq=y[q]
out=[f'lam {lam} val AUC {auc(zq,yq):.3f} emscad-only {auc(z[q&(src=="emscad")],y[q&(src=="emscad")]):.3f}']
for fpr in(.005,.01,.02,.05):
    k=np.quantile(zq[yq==0],1-fpr);out.append(f'recall@{fpr}: {(zq[yq==1]>k).mean():.2f}')
print(' '.join(out))

# --- Calibrate on validation and export ---
th=th.copy();th[np.abs(th)<0.012]=0;z=X@th+bias
q=np.array([d['split']=='val' for d in D]);y=np.array([d['y'] for d in D],float)
zz,yy=z[q],y[q];a,b=1.,0.
for _ in range(100):
    p=1/(1+np.exp(-(a*zz+b)));g=np.array([((p-yy)*zz).sum(),(p-yy).sum()]);w=p*(1-p)
    H=np.array([[(w*zz*zz).sum(),(w*zz).sum()],[(w*zz).sum(),w.sum()]])+1e-6*np.eye(2);d=np.linalg.solve(H,g);a-=d[0];b-=d[1]
r=yy.mean();b-=np.log(r/(1-r)) # now a log likelihood ratio, independent of the base rate
W={V[i]:round(float(th[i]),3) for i in np.nonzero(th)[0]}
print(len(W),'features; a,b',a,b)
s=json.dumps(W,separators=(',',':'),sort_keys=True)
open(os.path.join(ROOT,'extension/src/model.js'),'w').write('// Generated by tools/train.py from public-domain ads (EMSCAD) and live postings. Do not edit.\n(function (root) {\n  const RR = (root.RR = root.RR || {});\n  RR.MODEL = { bias: %.4f, scale: %.4f, shift: %.4f, weights: %s };\n})(globalThis);\n'%(bias,a,b,s))
