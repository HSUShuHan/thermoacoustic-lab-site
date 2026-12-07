# 掃描投影片的觀念題頁，抽出每題的 LaTeX 題幹與選項，和 Zuvio CSV 比對題數
import sys,re,os,glob
B=sys.argv[1] if len(sys.argv)>1 else ""
def frames(tex):
    # 回傳 (title, body)；只要題目頁（標題含 Quiz/Check，排除 Answers）
    out=[]
    for m in re.finditer(r'\\begin\{frame\}(?:\[[^]]*\])?\{([^}\n]*)\}(.*?)\\end\{frame\}',tex,re.S):
        t=m.group(1)
        if re.search(r'Quiz|Concept Check',t) and 'Answers' not in t and 'Answer' not in t: out.append((t,m.group(2)))
    return out
def items(body):
    m=re.search(r'\\begin\{enumerate\}(.*)\\end\{enumerate\}',body,re.S)
    if not m: return []
    parts=re.split(r'\\item\b',m.group(1))[1:]
    res=[]
    for p in parts:
        p=re.sub(r'\\setlength\\itemsep\{[^}]*\}','',p).strip()
        # 選項標記 A) B) C) D)
        pos=[(mm.start(),mm.group(1)) for mm in re.finditer(r'(?<![A-Za-z\\])([A-E])\)\s',p)]
        letters=[l for _,l in pos]
        if letters[:2]!=['A','B']: res.append((p,None)); continue
        stem=p[:pos[0][0]]; opts=[]
        for k,(s0,l) in enumerate(pos):
            e=pos[k+1][0] if k+1<len(pos) else len(p)
            opts.append(p[s0+len(l)+2:e])
        res.append((stem,opts))
    return res
def csvblocks(f):
    t=open(f,'rb').read().decode('big5'); bl=[]
    for l in t.splitlines():
        if l.startswith('4,'): bl.append([l.split(',',1)[1].split(',,')[0],0])
        elif l.startswith('a,') and bl: bl[-1][1]+=1
    return bl
def main():
  pass
if __name__ == "__main__":
    decks={}
    for course in ['動力學','熱力學']:
        for d in sorted(glob.glob(f'{B}/{course}/*/slide.tex')): decks[d]=course
    for d,course in decks.items():
        fr=frames(open(d,encoding='utf8').read())
        if not fr: continue
        print('==',d.split('/')[-2], len(fr),'quiz frames')
        for t,b in fr:
            it=items(b)
            print('   ',t[:60],'| items',len(it),'| parsed',sum(1 for s,o in it if o), '| opts',[len(o) if o else 0 for s,o in it])
    for f in sorted(glob.glob(f'{B}/*/zuvio題庫/*.csv')):
        print('CSV',f.split('/')[-3],f.split('/')[-1],[(b[0][:28],b[1]) for b in csvblocks(f)])
