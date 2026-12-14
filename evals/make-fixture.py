#!/usr/bin/env python3
"""Builds evals/fixture.json by running the same section chunking + Arabic-normalised BM25
that lib/rag.ts implements, over the six real documents pulled from his Drive.
Used to prove the eval harness end to end without his API keys."""
import json,re,math,unicodedata
from collections import Counter

CORPUS='/tmp/corpus'
meta=json.load(open(f'{CORPUS}/meta.json'))
qs=json.load(open('/downloads/se-rag/evals/questions.json'))

def norm(s):
    s=unicodedata.normalize('NFKC',s)
    s=re.sub(r'[\u064B-\u0652\u0670\u0640]','',s)
    s=s.replace('أ','ا').replace('إ','ا').replace('آ','ا').replace('ى','ي').replace('ة','ه')
    return s.replace('ؤ','و').replace('ئ','ي').lower()
def stem(w):
    for p in ('وال','بال','كال','فال','ال','و','ب','ل','ف','ك'):
        if w.startswith(p) and len(w)-len(p)>=3: w=w[len(p):]; break
    for v in ('ي','ت','ن','ا'):
        if w.startswith(v) and len(w)-1>=4: w=w[1:]; break
    for s in ('ها','هم','ات','ين','ون','يه','ه','ي','ا'):
        if w.endswith(s) and len(w)-len(s)>=3: w=w[:-len(s)]; break
    return w
def toks(s): return [stem(w) for w in re.split(r'[^0-9a-z\u0600-\u06FF]+',norm(s)) if len(w)>1]

HEAD=re.compile(r'^\s*(?:\d{1,2}\s*[.)\-]|(?:أولاً|ثانياً|ثالثاً|رابعاً|خامساً|سادساً|سابعاً|ثامناً|تاسعاً|عاشراً))')
def sections(text):
    lines=text.split('\n'); start=0
    for i,l in enumerate(lines):
        if HEAD.match(l): start=i; break
    lines=lines[start:]; secs=[]; cur=[]
    for l in lines:
        if HEAD.match(l) and cur and sum(len(x) for x in cur)>120:
            secs.append('\n'.join(cur)); cur=[l]
        else: cur.append(l)
    if cur: secs.append('\n'.join(cur))
    out=[]
    for s in secs:
        s=re.sub(r'\n+','\n',s).strip()
        while len(s)>1600:
            cut=s.rfind("\n",0,1600); cut=cut if cut>700 else 1600
            out.append(s[:cut]); s=s[cut:]
        if len(s)>=120: out.append(s)
    return out

docs=[]
for m in meta:
    for k,sec in enumerate(sections(open(m['path']).read())):
        docs.append({'title':m['title'],'section':sec.split('\n')[0][:120],'content':sec,
                     'toks':toks(sec)+toks(m['title'])})
N=len(docs); avgdl=sum(len(d['toks']) for d in docs)/N
df=Counter()
for d in docs:
    for t in set(d['toks']): df[t]+=1
idf={t:math.log(1+(N-c+0.5)/(c+0.5)) for t,c in df.items()}
def score(q,d):
    tf=Counter(d['toks']); s=0
    for t in set(toks(q)):
        if t in tf:
            f=tf[t]; s+=idf[t]*f*2.5/(f+1.5*(1-0.75+0.75*len(d['toks'])/avgdl))
    return s

out={}
for item in qs:
    ranked=sorted(docs,key=lambda d:score(item['q'],d),reverse=True)[:6]
    out[item['q']]={'hits':[{'title':d['title'],'section':d['section'],'content':d['content'],
                             'score':round(score(item['q'],d),4)} for d in ranked]}
json.dump(out,open('/downloads/se-rag/evals/fixture.json','w'),ensure_ascii=False,indent=1)
print('fixture questions:',len(out),'chunks:',N)
