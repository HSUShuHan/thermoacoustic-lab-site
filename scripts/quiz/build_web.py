# 從投影片觀念題頁抽 LaTeX 版題目，配上 Zuvio CSV 的答案與配分，輸出網頁版 JSON（數學式保留 LaTeX，由 KaTeX 顯示）
#   python3 scripts/quiz/build_web.py <115-1 課程資料夾> <輸出資料夾>
#   再用 node scripts/class-quiz-import.mjs --course <course> <輸出資料夾>/<course>-*.json --remote 匯入（取代同 id 的 CSV 版）
# 投影片題數和 CSV 對不上的題組（例如題目畫在圖裡）保留 CSV 文字。
import sys,re,os,json,glob,difflib
sys.path.insert(0,os.path.dirname(__file__)); from scan import frames, items
B=sys.argv[1]; OUT=sys.argv[2]
def text_part(t):
    t=t.replace('\\\\',' ')  # 換行 \\ 要先處理，否則下一行的「\ 」會吃掉一半
    t=re.sub(r'\\underline\{\\hspace\{[^}]*\}\}|\\rule\{[^}]*\}\{[^}]*\}','____',t)
    for _ in range(3): t=re.sub(r'\\(?:emph|textbf|key|textit)\{([^{}]*)\}',r'**\1**',t)
    t=t.replace("``","“").replace("''","”").replace('---','—').replace('--','–').replace('~',' ')
    t=t.replace('\\%','%').replace('\\&','&').replace('\\,',' ').replace('\\ ',' ').replace('\\ldots','…')
    t=re.sub(r'\\(?:quad|qquad|vspace\{[^}]*\}|hspace\{[^}]*\}|noindent|par|smallskip)','  ',t)
    t=t.replace('\\\\',' ')
    return t
def clean(s):
    s=re.sub(r'\\begin\{center\}.*?\\end\{center\}','',s,flags=re.S)
    s=re.sub(r'\\begin\{tikzpicture\}.*?\\end\{tikzpicture\}','',s,flags=re.S)
    parts=re.split(r'(\$[^$]*\$)',s)
    s=''.join(p if p.startswith('$') else text_part(p) for p in parts)
    s=re.sub(r'\s+',' ',s).strip()
    s=re.sub(r'(\s*\\quad)+$','',s).strip()
    return s
def csvblocks(f):
    import csv,io
    rows=list(csv.reader(io.StringIO(open(f,'rb').read().decode('big5'))))[1:]
    bl=[]
    for r in rows:
        if not r: continue
        if r[0]=='4': bl.append({'title':r[1].strip(),'qs':[]})
        elif r[0]=='a' and bl: bl[-1]['qs'].append({'stem':r[1],'options':[x for x in r[4:] if x.strip()],'answer':int(r[3])-1,'points':int(r[2] or 0)})
    return bl
plan=[ # (course, unit dir, csv source, frame filter)
 ('thermodynamics','熱力學','1. 緒論與基本概念 (Çengel Ch.1–2)','Ch1-2_ConceptQuiz',lambda t:'Exactness' not in t),
 ('thermodynamics','熱力學','2. 純物質的性質 (Çengel Ch.3)','Ch3_ConceptQuiz',None),
 ('thermodynamics','熱力學','3. 封閉系統的能量分析 (Çengel Ch.4)','Ch4_ConceptQuiz',None),
 ('thermodynamics','熱力學','4. 控制體積的質量與能量分析 (Çengel Ch.5)','Ch5_ConceptQuiz',None),
 ('thermodynamics','熱力學','5. 熱力學第二定律 (Çengel Ch.6)','Ch6_ConceptQuiz',None),
 ('thermodynamics','熱力學','6. 熵 (Çengel Ch.7)','Ch7_ConceptQuiz',None),
 ('dynamics','動力學','1. 質點位移','Ch12_ReadingQuiz',lambda t:t.startswith('Reading Quiz')),
 ('dynamics','動力學','1. 質點位移','Ch12_ConceptQuiz',lambda t:t.startswith('Concept Quiz')),
 ('dynamics','動力學','1. 質點位移','Ch12_AttentionQuiz',lambda t:t.startswith('Attention Quiz')),
 ('dynamics','動力學','2. 力與加速度','Ch13_ConceptQuiz',lambda t:t.startswith('Concept Check')),
 ('dynamics','動力學','3. 功與能','Ch14_ConceptQuiz',lambda t:t.startswith('Concept Check')),
 ('dynamics','動力學','4. 衝量與動量','Ch15_ConceptQuiz',lambda t:t.startswith('Concept Check')),
]
os.makedirs(OUT,exist_ok=True)
L='ABCDE'
def words(s): return set(re.findall(r'[a-z]{3,}',s.lower()))
report=[]
for course,cdir,unit,src,flt in plan:
    fr=[(t,b) for t,b in frames(open(f'{B}/{cdir}/{unit}/slide.tex',encoding='utf8').read()) if (flt is None or flt(t))]
    bl=csvblocks(f'{B}/{cdir}/zuvio題庫/{src}.csv')
    sets=[]; used=0
    for k,blk in enumerate(bl):
        sid=f'{course}/{src}/{k+1:02d}'
        it=[(s,o) for s,o in items(fr[k][1])] if k<len(fr) else []
        ok = len(it)==len(blk['qs']) and all(o and len(o)==len(q['options']) for (s,o),q in zip(it,blk['qs']))
        qs=[]
        for j,q in enumerate(blk['qs']):
            if ok:
                s,o=it[j]; stem=clean(s); opts=[f'{L[i]}. '+clean(x) for i,x in enumerate(o)]
                sim=len(words(stem)&words(q['stem']))/max(1,len(words(q['stem'])))
                if sim<0.5: report.append(f'低相似 {sid} Q{j+1}: {sim:.2f} | {stem[:60]} || {q["stem"][:60]}')
            else:
                stem,opts=q['stem'],q['options']
            qs.append({'kind':'mc','stem':stem,'options':opts,'answer':q['answer'],'points':q['points']})
        used+=ok
        if not ok: report.append(f'保留 CSV 文字 {sid}（投影片 {len(it)} 題 vs CSV {len(blk["qs"])} 題）')
        sets.append({'id':sid,'title':blk['title'],'questions':qs})
    json.dump({'note':f'自動產生：{src} 網頁版（題目文字取自投影片 LaTeX，答案與配分取自 {src}.csv）。投影片或 CSV 改了就重跑。','source':src,'sets':sets},
              open(f'{OUT}/{course}-{src}.json','w',encoding='utf8'),ensure_ascii=False,indent=1)
    print(f'{course:15s} {src:20s} 題組 {len(bl):2d}，LaTeX 版 {used:2d}')
print('\n'.join(report))
