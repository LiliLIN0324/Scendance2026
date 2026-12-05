# -*- coding: utf-8 -*-
"""Build a 12-slide, dark editorial product deck (PDF + PPTX + PNG previews)."""
from pathlib import Path
from build_lib import (
    PAPER, INK, GREEN, DEEP, SOFT, MUTED, LINE, WHITE, SANS, SERIF,
    Slide, T, R, L, I, render_pdf, render_png, write_pptx,
)

OUT = Path(__file__).resolve().parents[1] / "deliverables" / "product-share-2026-12"
OUT.mkdir(parents=True, exist_ok=True)
PREVIEW = OUT / "preview"
PREVIEW.mkdir(exist_ok=True)

TOTAL = 12
BG = "#0F1712"
PAPER2 = "#F3EFE2"
LIME = "#C9E27A"
GREEN2 = "#8FAE6A"
DARK_MUTED = "#A8B59A"
LIGHT_MUTED = "#5A6656"
DARK_LINE = "#2A3A2B"

SRC = {
    1: "演示场景 · 示意；场景资产来自仓库 showcase，非项目实拍",
    2: "来源：README.md 三个断点；docs/04",
    3: "真实界面 · docs/evidence/79/03 · 2026-11-19",
    4: "真实界面 · docs/evidence/79/03 · 3D 为演示资产",
    5: "真实界面 · docs/evidence/79/01 · 2026-11-19",
    6: "真实界面 · docs/evidence/79/01 · 2026-11-19",
    7: "来源：README.md 导出与分享；docs/04 第 5 步",
    8: "来源：docs/04 G2 / G5 / G4 / G6；均为未完成项",
    9: "来源：README.md 技术栈；953 万点 / 三档 LOD；529 个 GLB",
    10: "来源：README.md；场景图为仓库内演示资产",
    11: "来源：docs/04 路线图；不写日期，只写顺序",
    12: "演示场景 · 示意；二维码指向产品站",
}


def top(page, dark=True, kicker_text="", kicker_color=None):
    fg = WHITE if dark else INK
    muted = DARK_MUTED if dark else LIGHT_MUTED
    kc = kicker_color or (LIME if dark else GREEN2)
    els = [
        T(96, 40, 420, 28, "幕景 SCENDANCE", 16, fg, True, SANS, ls=2.8),
        T(1130, 40, 374, 28, f"{page:02d} / {TOTAL}", 15, muted, False, SANS, align="right", ls=2.2),
    ]
    if kicker_text:
        els.append(T(96, 112, 1100, 26, kicker_text, 15, kc, True, SANS, ls=2.6))
    return els


def footer(page, dark=True):
    c = DARK_LINE if dark else LINE
    m = "#74816B" if dark else "#8A9286"
    return [
        L(96, 838, 1504, 838, c, 1),
        T(96, 850, 1300, 22, SRC.get(page, ""), 11, m, False, SANS),
        T(1420, 850, 84, 22, "2026 · 12", 11, m, False, SANS, align="right", ls=0.8),
    ]


def h1(text, x=96, y=150, size=88, color=WHITE, w=1200, h=320, lh=1.08):
    return T(x, y, w, h, text, size, color, True, SANS, lh=lh, ls=-1.2)


def body(text, x=96, y=430, size=24, color=None, w=640, h=140, lh=1.65):
    return T(x, y, w, h, text, size, color or DARK_MUTED, False, SANS, lh=lh)


# ---------------------------------------------------------------- 01 cover
s1 = Slide(notes="先别讲功能。第一句就把问题立住：效果图不算方案。幕景做的是把真实场地变成能量、能摆、能交付的 3D 空间。")
s1.add(
    I(0, 0, 1600, 900, "cover.jpg"),
    I(0, 0, 1600, 900, "overlay-left.png"),
    I(0, 0, 1600, 900, "overlay-bottom.png"),
    T(96, 40, 420, 28, "幕景 SCENDANCE", 16, WHITE, True, SANS, ls=2.8),
    T(1040, 40, 464, 28, "AHOLO 全球 3D AI 黑客松 · 2026", 14, "#D6DEC8", False, SANS, align="right", ls=1.4),
    T(96, 170, 760, 26, "真实场景 · 3D 活动空间工作台", 17, LIME, True, SANS, ls=3.2),
    T(92, 214, 940, 300, "效果图，\n不算方案。", 132, WHITE, True, SANS, lh=1.02, ls=-3),
    R(96, 520, 72, 4, LIME),
    T(96, 552, 700, 120, "幕景把真实场地变成\n能量、能摆、能交付的 3D 空间。", 29, "#E7EAD9", False, SANS, lh=1.62),
    T(96, 800, 620, 24, "Aholo Reality  ×  Lux3D  ×  幕景", 14, "#C3CCB4", False, SANS, ls=1.2),
    T(1210, 800, 290, 24, "演示场景 · 示意", 12, "#D6DCC8", False, SANS, align="right", ls=0.6),
)

# ---------------------------------------------------------------- 02 gap
s2 = Slide(notes="效果图只回答看起来对不对，不回答摆不摆得下。量不准、摆不下、交不出，最后都变成返工。")
s2.add(R(0, 0, 1600, 900, BG))
s2.add(*top(2, True, "THE GAP / 00"))
s2.add(h1("图越好看，\n越容易输在现场。", 96, 160, 96, WHITE, 800, 300, 1.08))
s2.add(body("效果图只回答看起来对不对，\n不回答摆不摆得下。", 96, 470, 26, DARK_MUTED, 620, 110, 1.65))
s2.add(T(96, 760, 900, 40, "返工不是设计问题，是坐标问题。", 28, LIME, False, SERIF))
rows = [
    ("01", "量不准", "尺寸靠猜，现场对不上。", "拱门位置差半步，只能现场改。"),
    ("02", "摆不下", "分区与流线没有同一坐标系。", "图上的桌数，现场不一定摆得下。"),
    ("03", "交不出", "图、清单、平面各说各话。", "执行团队拿到三套数字。"),
]
for i, (num, title, lead, detail) in enumerate(rows):
    y = 190 + i * 206
    s2.add(T(864, y, 60, 26, num, 16, LIME, True, SANS, ls=2))
    s2.add(T(864, y + 30, 560, 52, title, 46, WHITE, True, SANS))
    s2.add(T(864, y + 90, 590, 32, lead, 20, "#D5DDCB", False, SANS))
    s2.add(T(864, y + 126, 590, 32, detail, 17, "#8E9B84", False, SANS))
    if i < 2:
        s2.add(L(864, y + 176, 1488, y + 176, DARK_LINE, 1))
s2.add(*footer(2, True))

# ---------------------------------------------------------------- 03 map site
s3 = Slide(notes="先看真实产品：在地图上选场地、圈范围，边界和尺寸直接长在地图上。不是先画一张效果图，再猜场地多大。")
s3.add(R(0, 0, 1600, 900, BG))
s3.add(*top(3, True, "THE MAP / 01"))
s3.add(h1("先把场地\n圈出来。", 96, 150, 94, WHITE, 520, 260, 1.08))
s3.add(body("不是手输尺寸。\n地图上圈范围，系统自动对齐。", 96, 440, 23, DARK_MUTED, 470, 110, 1.65))
s3.add(T(96, 600, 470, 40, "23.8 × 16.1 m", 33, LIME, True, SANS))
s3.add(T(96, 650, 470, 26, "0.1 m 精度 · 自动进撤销", 17, WHITE, False, SANS))
s3.add(T(96, 800, 450, 22, "真实界面 · 示例场地 · 非客户案例", 12, "#9FAC92", False, SANS))
s3.add(I(600, 0, 1000, 900, "map-clean.png"))
s3.add(L(600, 0, 600, 900, LIME, 2))
s3.add(*footer(3, True))

# ---------------------------------------------------------------- 04 same map
s4 = Slide(notes="2D 地图和 3D 场景共用一套坐标规则：地图上圈的边界与尺寸，直接进 3D；改一处，两边一起动。左右两个示例场地不同，规则相同。")
s4.add(R(0, 0, 1600, 900, BG))
s4.add(*top(4, True, "SAME COORDINATES / 02"))
s4.add(h1("2D 和 3D，\n共用一套坐标。", 96, 120, 68, WHITE, 1400, 180, 1.12))
s4.add(T(96, 300, 1300, 26, "两个示例，同一套坐标规则；改一处，两边一起动。", 19, LIME, False, SANS))
s4.add(I(0, 350, 800, 500, "map-city-crop.png"))
s4.add(I(0, 350, 800, 500, "overlay-map-sides.png"))
s4.add(I(800, 350, 800, 500, "scene07.jpg"))
s4.add(I(0, 0, 1600, 900, "overlay-bottom.png"))
s4.add(L(799, 350, 799, 900, LIME, 2))
s4.add(T(48, 818, 700, 28, "2D 示例 / 城市街区", 18, WHITE, True, SANS))
s4.add(T(848, 818, 700, 28, "3D 示例 / 草地婚礼", 18, WHITE, True, SANS))
s4.add(T(1210, 852, 300, 22, "3D 为演示资产", 11, "#D6DCC8", False, SANS, align="right"))
s4.add(*footer(4, True))

# ---------------------------------------------------------------- 05 agent on map
s5 = Slide(notes="Agent 不直接改画布，先在地图旁给出提案；人点确认才落盘。说往西挪 2 米，实测位移 2.000 米，0 残差。")
s5.add(R(0, 0, 1600, 900, BG))
s5.add(*top(5, True, "AGENT / ON THE MAP"))
s5.add(h1("在地图上\n直接改。", 96, 150, 94, WHITE, 500, 260, 1.08))
s5.add(body("说「往西挪 2 米」，先出提案；\n人点确认，才写进画布。", 96, 440, 23, DARK_MUTED, 470, 110, 1.65))
s5.add(T(96, 600, 470, 36, "Δx = −2.000 m", 31, LIME, True, SANS))
s5.add(T(96, 646, 470, 26, "0 残差 · 可撤销", 17, WHITE, False, SANS))
s5.add(T(96, 800, 500, 22, "真实界面 · 示例场地 · 非客户案例", 12, "#9FAC92", False, SANS))
s5.add(I(560, 0, 1040, 900, "map-agent.png"))
s5.add(L(560, 0, 560, 900, LIME, 2))
s5.add(*footer(5, True))

# ---------------------------------------------------------------- 06 zones on map
s6 = Slide(notes="先分区，再摆物料。七个分区、三条流线都落在同一张地图上；分区用途和室内外边界先确认，再进物料。")
s6.add(R(0, 0, 1600, 900, BG))
s6.add(*top(6, True, "ZONES / ON THE MAP"))
s6.add(h1("先分区，\n再摆物料。", 96, 150, 88, WHITE, 480, 260, 1.08))
s6.add(body("分区与流线，\n都落在同一张地图上。", 96, 440, 23, DARK_MUTED, 470, 110, 1.65))
s6.add(T(96, 610, 460, 26, "选场地 → 圈范围 → 摆物料", 15, LIME, True, SANS))
s6.add(T(96, 642, 460, 26, "→ Agent 改 → 交付", 15, LIME, True, SANS))
s6.add(T(96, 800, 500, 22, "真实界面 · 示例场地 · 非客户案例", 12, "#9FAC92", False, SANS))
s6.add(I(560, 0, 400, 900, "zones-panel.png"))
s6.add(I(960, 0, 640, 900, "zones-map.png"))
s6.add(L(960, 0, 960, 900, LIME, 2))
s6.add(*footer(6, True))

# ---------------------------------------------------------------- 07 delivery
s7 = Slide(notes="客户拿到图册，执行拿到清单和 DXF。件数与画布一致；链接是自包含快照，未登录能开。")
s7.add(R(0, 0, 1600, 900, PAPER2))
s7.add(*top(7, False, "DELIVERABLES / 05"))
s7.add(h1("一份方案，\n四种交付。", 96, 132, 78, INK, 640, 210, 1.1))
s7.add(T(96, 340, 520, 30, "客户拿图册，执行拿清单和平面。", 22, LIGHT_MUTED, False, SANS))
cards = [
    ("机位图册", "4 机位 + 离线 HTML", "PDF / HTML", "scene07.jpg"),
    ("物料清单", "件数 / 品类 / 尺寸", "CSV", None),
    ("DXF 平面", "按比例，可进 CAD", "1:100 · 米制", None),
    ("只读链接", "自包含快照，未登录可开", "编辑控件 0", "qr.png"),
]
for i, (title, desc, tag, img) in enumerate(cards):
    x = 96 + i * 360
    s7.add(R(x, 400, 330, 380, WHITE, 3, stroke="#D6DEC9", sw=1))
    if i == 0:
        s7.add(I(x + 14, 414, 302, 180, img, radius=2))
    elif i == 1:
        s7.add(T(x + 18, 430, 290, 24, "物料清单", 14, LIGHT_MUTED, False, SANS))
        for j in range(5):
            y = 468 + j * 30
            s7.add(L(x + 18, y, x + 312, y, "#E3E7DA", 1))
            s7.add(T(x + 18, y + 6, 170, 20, ["迎宾牌", "拱门", "餐桌", "花艺", "灯光"][j], 12, INK, False, SANS))
            s7.add(T(x + 240, y + 6, 60, 20, ["2", "1", "8", "12", "6"][j], 12, GREEN2, True, SANS, align="right"))
    elif i == 2:
        s7.add(T(x + 18, 430, 290, 24, "PLAN / 1:100", 12, LIGHT_MUTED, False, SANS, ls=1.2))
        s7.add(R(x + 24, 470, 282, 170, "#F7F5ED", 1, stroke="#C9D3BC", sw=1))
        for j in range(4):
            s7.add(L(x + 36, 500 + j * 34, x + 292, 500 + j * 34, "#B9C6AA", 1))
        for j in range(5):
            s7.add(L(x + 54 + j * 48, 482, x + 54 + j * 48, 630, "#B9C6AA", 1))
        s7.add(L(x + 116, 520, x + 216, 520, GREEN2, 2))
        s7.add(L(x + 116, 574, x + 216, 574, GREEN2, 2))
        s7.add(L(x + 116, 520, x + 116, 574, GREEN2, 2))
        s7.add(L(x + 216, 520, x + 216, 574, GREEN2, 2))
    else:
        s7.add(I(x + 92, 430, 146, 146, img))
    s7.add(T(x + 20, 612, 290, 34, title, 24, INK, True, SANS))
    s7.add(T(x + 20, 654, 290, 50, desc, 15, LIGHT_MUTED, False, SANS, lh=1.5))
    s7.add(T(x + 20, 726, 290, 22, tag, 12, GREEN2, True, SANS, ls=1))
s7.add(T(96, 804, 1100, 24, "件数与画布一致；链接是自包含快照。", 14, LIGHT_MUTED, False, SANS))
s7.add(*footer(7, False))

# ---------------------------------------------------------------- 08 boundary
s8 = Slide(notes="这条边界是我们自己划的。分享丢件、分享页没真实背景、标定入口没露出、缩放和数量会算错，都还在。")
s8.add(R(0, 0, 1600, 900, BG))
s8.add(*top(8, True, "BOUNDARIES / 06"))
s8.add(h1("我们先说\n做不到什么。", 96, 150, 92, WHITE, 700, 240, 1.08))
s8.add(T(96, 420, 620, 30, "边界不是免责，是交付前的验收条件。", 21, DARK_MUTED, False, SANS))
rows8 = [
    ("G2", "分享丢件", "含本机库件会静默少件；分享前检测并明确提示。", "正在修"),
    ("G5", "分享页缺真实环境", "目前是布局示意；真实背景与物料表在补。", "正在修"),
    ("G4", "标定入口未暴露", "米制标定没入口；不说误差 ≤2%。", "下一步"),
    ("G6", "缩放与数量会算错", "「放大 10%」会算成 0.2×；只演示移动。", "下一步"),
]
for i, (code, title, desc, status) in enumerate(rows8):
    y = 180 + i * 154
    s8.add(T(770, y, 70, 24, code, 15, LIME, True, SANS, ls=1.4))
    s8.add(T(850, y - 6, 520, 40, title, 31, WHITE, True, SANS))
    s8.add(T(850, y + 44, 560, 44, desc, 17, DARK_MUTED, False, SANS, lh=1.45))
    fill = LIME if status == "正在修" else "#2A3A2B"
    fg = BG if status == "正在修" else LIME
    s8.add(R(1360, y - 2, 126, 30, fill, 15))
    s8.add(T(1360, y + 4, 126, 20, status, 11, fg, True, SANS, align="center"))
    if i < 3:
        s8.add(L(770, y + 126, 1488, y + 126, DARK_LINE, 1))
s8.add(T(96, 740, 560, 50, "看起来对，\n不等于量得准。", 30, LIME, False, SERIF, lh=1.35))
s8.add(*footer(8, True))

# ---------------------------------------------------------------- 09 tech stack
s9 = Slide(notes="Aholo 把手机拍的东西变成能进画布的场地；Lux3D 把一句描述变成能落位的 GLB；幕景负责画布、Agent 和交付。")
s9.add(R(0, 0, 1600, 900, BG))
s9.add(*top(9, True, "TECH STACK / 07"))
s9.add(h1("Aholo 重建，\nLux3D 生成，\n幕景组织。", 96, 140, 72, WHITE, 980, 300, 1.14))
s9.add(T(96, 444, 700, 30, "三块技术，缺一不可。", 21, LIME, False, SANS))
cols9 = [
    ("01", "Aholo Reality", "手机照片 / 视频\n→ 3DGS 场地", "953 万点 · 三档 LOD"),
    ("02", "Lux3D", "一句描述\n→ GLB 物料", "529 件物料库"),
    ("03", "幕景", "矢量壳 + Agent\n→ 方案与交付", "同一份数据 · 四种出口"),
]
for i, (num, title, desc, metric) in enumerate(cols9):
    x = 96 + i * 500
    if i:
        s9.add(L(x - 36, 528, x - 36, 748, DARK_LINE, 1))
    s9.add(T(x, 528, 60, 24, num, 14, LIME, True, SANS, ls=1.6))
    s9.add(T(x, 560, 440, 36, title, 28, WHITE, True, SANS))
    s9.add(T(x, 606, 420, 60, desc, 17, DARK_MUTED, False, SANS, lh=1.55))
    s9.add(T(x, 700, 430, 26, metric, 15, LIME, True, SANS, ls=0.4))
s9.add(T(96, 790, 900, 34, "少一个，就只能靠猜。", 26, LIME, False, SERIF))
s9.add(*footer(9, True))

# ---------------------------------------------------------------- 10 scenarios
s10 = Slide(notes="婚礼最难：分区多、流线复杂、还要好看。换到企业活动和场地招商，工作流不变。")
s10.add(
    I(0, 0, 533, 900, "scene07-3x4.jpg"),
    I(533, 0, 533, 900, "scene06-3x4.jpg"),
    I(1066, 0, 534, 900, "scene01-3x4.jpg"),
    I(0, 0, 1600, 900, "overlay-soft.png"),
    I(0, 0, 1600, 900, "overlay-top.png"),
    I(0, 0, 1600, 900, "overlay-bottom.png"),
    *top(10, True, "SCENARIOS / 08"),
    h1("婚礼、企业活动、\n场地招商。", 96, 130, 74, WHITE, 1100, 210, 1.12),
    R(96, 322, 360, 36, BG, 2),
    T(110, 329, 340, 26, "演示场景，不是客户案例。", 15, LIME, True, SANS, ls=0.4),
)
labels = [
    ("婚礼", "七分区 · 宾客流线", 48),
    ("企业活动", "签到 · 主会场 · 疏散", 581),
    ("场地招商", "空场 · 可售方案", 1114),
]
for title, desc, x in labels:
    s10.add(T(x, 712, 430, 34, title, 28, WHITE, True, SANS))
    s10.add(T(x, 752, 430, 26, desc, 15, "#D6DEC8", False, SANS))
for x in (533, 1066):
    s10.add(L(x, 0, x, 900, "#FFFFFF44", 1))
s10.add(T(1210, 832, 300, 22, "演示场景 · 示意", 11, "#D6DCC8", False, SANS, align="right"))
s10.add(*footer(10, True))

# ---------------------------------------------------------------- 11 roadmap
s11 = Slide(notes="先修分享，再补标定与精确编辑。不写日期，只写顺序。")
s11.add(R(0, 0, 1600, 900, PAPER2))
s11.add(*top(11, False, "ROADMAP / 09"))
s11.add(h1("接下来，\n只做四件事。", 96, 138, 82, INK, 700, 230, 1.1))
s11.add(T(1180, 108, 330, 300, "04", 260, "#E4E8D8", True, SANS, align="right", lh=1.0, ls=-6))
s11.add(T(1180, 398, 330, 24, "FOUR THINGS", 11, "#B9C6AA", True, SANS, align="right", ls=2.2))
s11.add(T(96, 360, 600, 30, "不写日期，只写顺序。", 22, LIGHT_MUTED, False, SANS))
rows11 = [
    ("01", "G2 分享丢件", "含本机库件会静默少件；分享前检测并提示。", "正在修"),
    ("02", "G5 分享页真实环境", "补 3DGS 背景与物料表；没有时明确标「平面预览」。", "正在修"),
    ("03", "G4 标定入口", "已知长度校准；误差有实测记录，才谈 ≤2%。", "下一步"),
    ("04", "G6 缩放与数量", "「放大 10%」与「加两盏」不再算错。", "下一步"),
]
for i, (num, title, desc, status) in enumerate(rows11):
    y = 430 + i * 98
    s11.add(T(96, y + 8, 52, 24, num, 14, GREEN2, True, SANS, ls=1.2))
    s11.add(T(160, y, 390, 38, title, 25, INK, True, SANS))
    s11.add(T(590, y + 4, 680, 40, desc, 16, LIGHT_MUTED, False, SANS, lh=1.4))
    fill = GREEN2 if status == "正在修" else WHITE
    fg = WHITE if status == "正在修" else GREEN2
    s11.add(R(1320, y + 2, 126, 30, fill, 15, stroke=None if status == "正在修" else GREEN2, sw=1))
    s11.add(T(1320, y + 8, 126, 20, status, 11, fg, True, SANS, align="center"))
    s11.add(L(96, y + 76, 1504, y + 76, "#D6DEC9", 1))
s11.add(*footer(11, False))

# ---------------------------------------------------------------- 12 CTA
s12 = Slide(notes="二维码里是一个只读方案，不用登录。想试自己的场地，采集 200 张起，先过评分闸，再谈方案。")
s12.add(R(0, 0, 720, 900, BG))
s12.add(I(700, 0, 900, 900, "scene07-right.jpg"))
s12.add(L(700, 0, 700, 900, LIME, 2))
s12.add(
    T(96, 40, 420, 28, "幕景 SCENDANCE", 16, WHITE, True, SANS, ls=2.8),
    T(96, 150, 400, 26, "SCAN / TRY", 15, LIME, True, SANS, ls=3),
    T(92, 196, 560, 240, "扫码，\n走进去看。", 94, WHITE, True, SANS, lh=1.1, ls=-2),
    T(96, 456, 540, 100, "只读方案，未登录可开；\n也可以带自己的场地来试。", 21, "#D6DEC8", False, SANS, lh=1.65),
    R(96, 580, 250, 250, WHITE, 2),
    I(116, 600, 210, 210, "qr.png"),
    T(380, 600, 280, 60, "扫码看方案\n未登录可开", 18, WHITE, True, SANS, lh=1.55),
    T(380, 690, 280, 26, "采集 200 张起", 15, LIME, True, SANS),
    T(380, 724, 280, 26, "先过评分闸", 15, LIME, True, SANS),
    T(96, 864, 560, 22, "https://scendance.lilicoding.space", 12, "#9FAC92", False, SANS),
    T(96, 840, 300, 22, "演示场景 · 示意", 11, "#9FAC92", False, SANS),
)

slides = [s1, s2, s3, s4, s5, s6, s7, s8, s9, s10, s11, s12]

if __name__ == "__main__":
    render_pdf(slides, OUT / "02-主deck-12页.pdf", OUT / "02-主deck-12页.html")
    write_pptx(slides, OUT / "02-主deck-12页.pptx")
    for i, s in enumerate(slides, 1):
        render_png(s, PREVIEW / f"slide12-{i:02d}.png")
