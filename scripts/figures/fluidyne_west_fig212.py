# 重繪 C. D. West, Liquid Piston Stirling Engines (1983) 圖 2.12「Reservoir and coiled output tube machine」
# → public/images/courses/heat-engines/fluidyne-west.svg（熱機學課程頁最上面的示意圖）。
# 座標是從書頁 300 dpi 掃描圖上量出來的（RAW，像素）；掃描圖歪了約 0.75°，輸出時轉正。
#   python3 scripts/figures/fluidyne_west_fig212.py            # 輸出正式 SVG
#   python3 scripts/figures/fluidyne_west_fig212.py --raw out.svg   # 不轉正、不加標籤，用來疊在掃描圖上比對
import sys

RAW = "--raw" in sys.argv
TH = 0.011  # 掃描歪斜（弧度）
def R(x, y):
    if RAW: return (x, y)
    return (x - TH * (y - 700), y + TH * (x - 405))
def P(pts): return " ".join(f"{x:.1f},{y:.1f}" for x, y in (R(*p) for p in pts))

NAVY, RED, BLUE = "#1e3a5f", "#dc2626", "#1d4ed8"
LIQ, OUT, HOTGAS, COLDGAS, GAS = "#dbe7f3", "#a9c3de", "#fde3e3", "#e3ecfb", "#f8fafc"
W_OUT, W_IN, W_BACK_OUT, W_BACK_IN, LW = 56, 47, 52, 43, 4.5

# 圓頭（盤管轉彎處）的中心
capA, cap1, capB, cap2, capC, cap3 = (96, 765.5), (723, 857), (97, 951), (723, 1035.6), (105, 1127), (713, 1217.3)
mid_top, mid_level, mid_elbow = (405.5, 287), (406.5, 360), (412, 716)      # 輸出管直立段（開口通大氣）
inner_top, inner_elbow = (193.5, 607), (199.5, 1223.5)                 # 插進加熱端的那一段

def tube(points, wo, wi, fill, cap="round", join="round", round_at=()):
    # round_at：只有這些端點畫圓頭（其餘端點平切）。先畫全部外框再畫全部填色，圓頭和管身才不會互相蓋出多餘的弧線
    p = P(points)
    o = f'<polyline points="{p}" fill="none" stroke="{NAVY}" stroke-width="{wo}" stroke-linecap="{cap}" stroke-linejoin="{join}"/>\n'
    f = f'<polyline points="{p}" fill="none" stroke="{fill}" stroke-width="{wi}" stroke-linecap="{cap}" stroke-linejoin="{join}"/>\n'
    for c in round_at:
        x, y = R(*c)
        o += f'<circle cx="{x:.1f}" cy="{y:.1f}" r="{wo/2}" fill="{NAVY}"/>\n'
        f += f'<circle cx="{x:.1f}" cy="{y:.1f}" r="{wi/2}" fill="{fill}"/>\n'
    return o + f
def poly(points, fill, stroke="none"): return f'<polygon points="{P(points)}" fill="{fill}" stroke="{stroke}" stroke-width="{LW}" stroke-linejoin="miter"/>\n'
def line(points): return f'<polyline points="{P(points)}" fill="none" stroke="{NAVY}" stroke-width="{LW}" stroke-linecap="square" stroke-linejoin="miter"/>\n'

s = ""
# 儲液槽與裡面的液體
res = [(55, 526), (752, 520), (762, 1298), (65, 1305)]
s += poly(res, "url(#dash)")
# 加熱端、冷卻端：上段是氣體，下段是液體
hot = dict(l=142, r=231, top=258, lvl=362, bot=635, dx=4)   # dx：從頂到底因歪斜造成的 x 位移
cold = dict(l=572, r=659, top=252, lvl=357, bot=628, dx=4)
for c, gas in ((hot, HOTGAS), (cold, COLDGAS)):
    s += poly([(c["l"], c["top"]), (c["r"], c["top"]), (c["r"] + 1, c["lvl"]), (c["l"] + 1, c["lvl"])], gas)
    s += poly([(c["l"] + 1, c["lvl"]), (c["r"] + 1, c["lvl"]), (c["r"] + c["dx"], c["bot"]), (c["l"] + c["dx"], c["bot"])], "url(#dash)")
# 連通兩端的氣體通道（屋頂形）
roof_out = [(173, 258), (400, 68), (629, 252)]
roof_in = [(199, 258), (400, 93), (599, 252)]
s += poly(roof_out + roof_in[::-1], GAS)
# 盤管：後面的三段先畫
for a, b in ((capA, cap1), (capB, cap2), (capC, cap3)):
    s += tube([a, b], W_BACK_OUT, W_BACK_IN, OUT)
# 插進加熱端的直管＋最底下的水平段（在後段之前、前段之後）
s += tube([inner_top, inner_elbow, cap3], W_OUT, W_IN, OUT, cap="butt", round_at=[cap3])
# （原圖在每支管子的開口端都畫了一條橫線，看起來像封閉；這些都是通管，所以開口端不畫線）
# 前面的三段；最上面那段接到直立的輸出管
s += tube([mid_top, mid_elbow, capA], W_OUT, W_IN, OUT, cap="butt", join="miter", round_at=[capA])
s += tube([capB, cap1], W_OUT, W_IN, OUT)
s += tube([capC, cap2], W_OUT, W_IN, OUT)
# 輸出管液面以上是空的
hw, hl = W_IN / 2, (W_OUT - LW) / 2   # 管內半寬、到管壁中心線的半寬
s += poly([(mid_top[0] - hw, 287), (mid_top[0] + hw, 287), (mid_level[0] + hw, 360), (mid_level[0] - hw, 360)], "#ffffff")
s += line([(mid_level[0] - hl, 360), (mid_level[0] + hl, 360)])
# 外框線：儲液槽（上緣被三支管子截斷）、兩端的管壁與液面、氣體通道
s += line([(146, 525), (55, 526), (65, 1305), (762, 1298), (752, 520), (662, 521)])
s += line([(235, 524), (382, 523)]) + line([(436, 522), (576, 521)])
s += line([(173, 258), (142, 258), (146, 635)]) + line([(235, 634), (231, 258), (199, 258)])
s += line([(599, 252), (572, 252), (576, 628)]) + line([(663, 628), (659, 252), (629, 252)])
s += line([(143, 362), (232, 362)]) + line([(573, 357), (660, 357)])
s += line(roof_out) + line(roof_in)

# ---------- 版面：SVG 裡只有引擎和編號；部位名稱與功能說明寫在頁面的 HTML 裡 ----------
# （說明文字放進 SVG 會用到系統字型、字又擠，改由頁面用網站字型排版；編號要和 heat-engines.mdx 的說明對得上）
K, TX, TY = 0.62, -14, -22
def T(x, y):
    x, y = R(x, y)
    return (TX + K * x, TY + K * y)
def badge(x, y, n, color=NAVY, r=19):
    return (f'<circle cx="{x:.1f}" cy="{y:.1f}" r="{r}" fill="{color}" stroke="#ffffff" stroke-width="3"/>'
            f'<text x="{x:.1f}" y="{y + 8.5:.1f}" text-anchor="middle" font-size="24" font-weight="600" fill="#ffffff">{n}</text>\n')

# (編號, 顏色, 圖上編號的位置（掃描圖座標，可多個）, 引線終點)
# 1 加熱端 2 冷卻端 3 氣體通道 4 移氣器（兩支管裡的水柱） 5 儲液槽 6 輸出管 7 輸出管開口
ITEMS = [
    (1, RED, [(187, 308)], None),
    (2, BLUE, [(616, 304)], None),
    (3, NAVY, [(545, 118)], (492, 154)),
    (4, NAVY, [(187, 470), (616, 470)], None),
    (5, NAVY, [(506, 615)], None),
    (6, NAVY, [(450, 898)], None),
    (7, NAVY, [(408, 205)], (407, 280)),
]
labels = ""
if not RAW:
    for n, color, spots, lead in ITEMS:
        for sp in spots:
            bx, by = T(*sp)
            if lead:
                lx, ly = T(*lead)
                labels += f'<line x1="{bx:.1f}" y1="{by:.1f}" x2="{lx:.1f}" y2="{ly:.1f}" stroke="{NAVY}" stroke-width="2.5"/>\n'
            labels += badge(bx, by, n, color)

VW, H = 478, 800
vb = "0 40 1266 1300" if RAW else f"0 0 {VW} {H}"
drawing = s if RAW else f'<g transform="translate({TX} {TY}) scale({K})">\n{s}</g>\n'
svg = f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="{vb}" font-family="Inter, 'Helvetica Neue', Arial, sans-serif">
<title>液柱活塞史特靈引擎（Fluidyne）：儲液槽與盤繞輸出管構型，圖上編號 1–7 對應頁面的說明。重繪自 C. D. West, Liquid Piston Stirling Engines (1983), Fig. 2.12</title>
<defs>
<pattern id="dash" width="46" height="22" patternUnits="userSpaceOnUse"><rect width="46" height="22" fill="{LIQ}"/><path d="M4 6h22M28 17h16" stroke="#8fa9c4" stroke-width="2"/></pattern>
</defs>
{drawing}{labels}</svg>
'''
out = sys.argv[sys.argv.index("--raw") + 1] if RAW else "public/images/courses/heat-engines/fluidyne-west.svg"
open(out, "w", encoding="utf8").write(svg)
print("wrote", out, len(svg))
