# -*- coding: utf-8 -*-
"""Build the 14-slide product-share deck (PDF + PPTX + PNG previews)."""
from pathlib import Path
from build_lib import (PAPER, INK, GREEN, DEEP, SOFT, MUTED, LINE, WHITE, SANS, SERIF,
                       Slide, T, R, L, I, render_pdf, render_png, write_pptx)

OUT = Path(__file__).resolve().parents[1] / "deliverables" / "product-share-2026-12"
OUT.mkdir(parents=True, exist_ok=True)
PREVIEW = OUT / "preview"
PREVIEW.mkdir(exist_ok=True)

TOTAL = 14
SRC = {
    1: "",
    2: "来源：docs/04 第 1–4 步；AGENTS.md 第六节",
    3: "来源：docs/04 第 3–5 步",
    4: "来源：README.md 五步链路",
    5: "来源：docs/04 · 场地自动对齐 23.8 × 16.1 m；README.md  953 万点 / 三档 LOD",
    6: "来源：README.md Demo 场景；分区与流线为示意",
    7: "来源：docs/04 第 4 步；界面实拍 2026-11-19",
    8: "来源：README.md 导出与分享；docs/04 第 5 步",
    9: "来源：README.md 技术栈；529 个 GLB 物料",
    10: "来源：AGENTS.md 第六节；docs/04 第 5 步",
    11: "来源：docs/01 采集评分；docs/04 G5",
    12: "来源：docs/04 第三节 G2–G6",
    13: "来源：README.md；场景图为仓库内示意资产",
    14: "演示场景 · 示意；二维码指向产品站",
}


def header(page, dark=False, no_footer=False):
    fg = "#E9EEDD" if dark else INK
    muted = "#B9C6AA" if dark else MUTED
    els = [
        T(96, 46, 360, 30, "幕景 SCENDANCE", 17, fg, True, SANS, ls=2.6),
        T(1120, 46, 384, 30, f"{page:02d} / {TOTAL}", 17, muted, False, SANS, align="right", ls=2),
    ]
    if not no_footer:
        els += [
            L(96, 838, 1504, 838, "#4A5A45" if dark else LINE, 1),
            T(96, 850, 1120, 24, SRC.get(page, ""), 13, muted, False, SANS),
            T(1480, 850, 24, 24, "·", 13, muted, False, SANS, align="right"),
        ]
    return els


def kicker(text, color=GREEN):
    return T(96, 108, 900, 26, text, 18, color, True, SANS, ls=2.2)


def h2(text, y=145, size=58, color=INK, w=1400, lh=1.16):
    return T(96, y, w, 150, text, size, color, True, SANS, lh=lh)


def sub(text, y=230, size=26, color=DEEP, w=1200, lh=1.5):
    return T(96, y, w, 80, text, size, color, False, SANS, lh=lh)


def chip(x, y, w, text, dark=False, fill=None):
    fill = fill or ("#33422F" if dark else "#EDF1E3")
    fg = "#E9EEDD" if dark else DEEP
    return [R(x, y, w, 38, fill, 19), T(x + 18, y + 7, w - 36, 26, text, 15, fg, True, SANS, ls=0.6)]


# ---------------- 01 cover ----------------
s1 = Slide(notes="先别讲功能。问一句：你上一次看到的效果图，现场搭出来差多少？幕景做的，是把真实场地先变成能走进去、能量尺寸的空间。")
s1.add(
    I(0, 0, 1600, 900, "cover.jpg"),
    T(96, 46, 420, 30, "幕景 SCENDANCE", 18, "#F4F6EC", True, SANS, ls=2.8),
    T(1040, 46, 464, 30, "AHOLO 全球 3D AI 黑客松 · 2026", 15, "#C3CCB4", False, SANS, align="right", ls=1.6),
    T(110, 236, 760, 30, "真实场景 · 3D 活动空间工作台", 20, "#CFE0B8", True, SANS, ls=3.2),
    T(104, 286, 820, 220, "让真实场地\n可以搭建", 92, "#FFFFFF", True, SANS, lh=1.1, ls=-1.5),
    T(110, 540, 680, 90, "生成模型给你一张好看的图；\n幕景给你一个量得准、摆得下、交得出的场地。", 26, "#E7EAD9", False, SANS, lh=1.6),
)
for i, (label, w) in enumerate([("Aholo 重建", 190), ("Lux3D 生成", 200), ("交付三件套", 210)]):
    x = 110 + sum([190, 200, 210][:i]) + i * 14
    s1.add(R(x, 700, w, 44, "#2A3626", 22, stroke="#FFFFFF", sw=1))
    s1.add(T(x + 22, 710, w - 30, 26, label, 16, "#F1F3E8", False, SANS, ls=0.8))
s1.add(T(1200, 812, 300, 24, "演示场景 · 示意", 13, "#D6DCC8", False, SANS, align="right", ls=0.8))

# ---------------- 02 contrast ----------------
s2 = Slide(notes="左边这张图很漂亮，但它不能告诉你桌子离通道多远。右边不是另一张效果图，是同一份方案带上了尺寸、碰撞和流线。差别不在好不好看，在能不能照着搭。")
s2.add(*header(2), kicker("LOOKS RIGHT / BUILDS RIGHT"))
s2.add(h2("看起来对，和搭得出来", 138, 58), sub("生成模型给图，幕景给能施工的场地", 218, 26))
s2.add(I(96, 300, 690, 420, "scene07-dim.jpg", radius=6))
s2.add(I(814, 300, 690, 420, "scene07-grid.jpg", radius=6))
s2.add(T(120, 318, 300, 34, "看起来对", 22, "#FFFFFF", True, SANS, ls=1.2))
s2.add(T(838, 318, 300, 34, "摆得下", 22, "#FFFFFF", True, SANS, ls=1.2))
# dimension lines on right image
s2.add(L(860, 352, 1420, 352, "#FFFFFF", 1.5), L(860, 344, 860, 360, "#FFFFFF", 1.5), L(1420, 344, 1420, 360, "#FFFFFF", 1.5))
s2.add(T(1100, 320, 120, 24, "23.8 m", 15, "#FFFFFF", True, SANS, align="center"))
s2.add(L(1450, 380, 1450, 680, "#FFFFFF", 1.5), L(1442, 380, 1458, 380, "#FFFFFF", 1.5), L(1442, 680, 1458, 680, "#FFFFFF", 1.5))
s2.add(T(1360, 510, 80, 24, "16.1 m", 15, "#FFFFFF", True, SANS, align="right"))
s2.add(L(880, 690, 1180, 640, "#F0F4E4", 2, dash=True))
s2.add(T(884, 700, 320, 24, "通道 1.2 m", 15, "#F0F4E4", True, SANS))
s2.add(T(96, 764, 1408, 50, "生成模型给你一张好看的图；幕景给你一个量得准、摆得下、交得出的真实场地方案。", 26, INK, False, SANS, align="center"))

# ---------------- 03 three breakpoints ----------------
s3 = Slide(notes="这三个断点不是想象出来的。量不准，现场就要改；摆不下，客户到现场才发现通道堵了；交不出，执行团队拿到的图、清单、平面是三套数字。")
s3.add(*header(3), kicker("THREE BREAKS"))
s3.add(h2("效果图之后的三个断点", 138, 58), sub("量不准、摆不下、交不出——改一版，返工三天", 220, 26))
cols = [
    ("01", "量不准", "尺寸靠猜，现场对不上。\n拱门差 40 cm，只能现场锯短。"),
    ("02", "摆不下", "分区与流线没有同一坐标系。\n8 桌的图，现场只放得下 6 桌。"),
    ("03", "交不出", "图、清单、平面各说各话。\n执行团队拿到三套数字。"),
]
for i, (num, title, body) in enumerate(cols):
    x = 96 + i * 486
    s3.add(T(x, 300, 440, 120, num, 110, "#DCE6C9", True, SANS, lh=1.0))
    s3.add(L(x, 424, x + 120, 424, GREEN, 3))
    s3.add(T(x, 452, 440, 46, title, 38, INK, True, SANS))
    s3.add(T(x, 512, 420, 100, body, 22, MUTED, False, SANS, lh=1.6))
# simple line icons
s3.add(R(96, 700, 54, 4, GREEN), R(96, 712, 4, 18, GREEN), R(142, 712, 4, 18, GREEN))
s3.add(L(578, 704, 650, 704, GREEN, 3), L(636, 692, 650, 704, GREEN, 3), L(636, 716, 650, 704, GREEN, 3))
for j in range(3):
    s3.add(R(1060 + j * 10, 692 + j * 6, 54, 30, "#00000000", 2, stroke=GREEN, sw=2))
s3.add(T(96, 760, 1408, 40, "返工不是设计问题，是坐标问题。", 26, DEEP, False, SERIF, align="center"))

# ---------------- 04 five steps ----------------
s4 = Slide(notes="五步里只有第三步要等，重建；其余都是人在画布上做决定。尺寸必须从场地长出来，不能先摆桌子再猜场地多大。")
s4.add(*header(4), kicker("FIVE STEPS"))
s4.add(h2("一条方案的五步", 138, 58), sub("选场地、圈范围、采集重建、摆方案、交付", 220, 26))
steps = [
    ("01", "选场地", "真实扫描或空白场地", "place"),
    ("02", "圈范围", "锚点 + 边界成为坐标系", "scope"),
    ("03", "采集重建", "手机采集，Aholo 出 3DGS", "Aholo"),
    ("04", "摆方案", "七分区 / 三流线，Agent 协作", "Agent"),
    ("05", "交付", "图册 / CSV / DXF / 链接", "export"),
]
s4.add(L(160, 470, 1440, 470, LINE, 2))
for i, (num, title, desc, tag) in enumerate(steps):
    x = 160 + i * 320
    s4.add(R(x - 30, 440, 60, 60, PAPER, 30, stroke=GREEN, sw=2))
    s4.add(T(x - 30, 452, 60, 34, num, 18, GREEN, True, SANS, align="center"))
    s4.add(T(x - 120, 330, 240, 40, title, 28, INK, True, SANS, align="center"))
    s4.add(T(x - 130, 540, 260, 70, desc, 18, MUTED, False, SANS, align="center", lh=1.5))
    s4.add(T(x - 80, 620, 160, 24, tag, 13, GREEN, True, SANS, align="center", ls=1.2))
s4.add(R(96, 720, 1408, 72, "#EDF1E3", 8))
s4.add(T(124, 736, 1350, 40, "第 3 步之前，尺寸必须从场地长出来；不能先摆桌子，再猜场地多大。", 22, DEEP, False, SANS))

# ---------------- 05 real site ----------------
s5 = Slide(notes="这张场地不是画出来的，是扫描出来的。它进来的时候已经带米制尺寸，23.8 乘 16.1 米。改结构，尺寸进撤销历史。先有坐标系，后面的摆放才有意义。")
s5.add(I(0, 0, 860, 900, "scene07.jpg"))
s5.add(T(40, 824, 300, 24, "演示场景 · 示意", 13, "#E6EBD8", False, SANS))
# dimension lines on image
s5.add(L(120, 690, 760, 690, "#FFFFFF", 2), L(120, 678, 120, 702, "#FFFFFF", 2), L(760, 678, 760, 702, "#FFFFFF", 2))
s5.add(T(360, 652, 180, 30, "23.8 m", 18, "#FFFFFF", True, SANS, align="center"))
s5.add(L(96, 250, 96, 620, "#FFFFFF", 2), L(84, 250, 108, 250, "#FFFFFF", 2), L(84, 620, 108, 620, "#FFFFFF", 2))
s5.add(T(104, 248, 120, 24, "16.1 m", 15, "#FFFFFF", True, SANS))
s5.add(T(920, 150, 580, 120, "场地先对齐，\n再谈设计", 58, INK, True, SANS, lh=1.16))
s5.add(T(920, 300, 540, 50, "场地自动对齐到扫描实测尺寸，不是手输。", 22, MUTED, False, SANS))
metrics = [("23.8 × 16.1", "m", "场地宽深 · 0.1 m 精度", 1330), ("953 万", "点", "三档 LOD，首屏 50.7 MB", 1108), ("0.0", "mm", "3° 斜场贴地残差", 1012)]
for i, (num, unit, label, ux) in enumerate(metrics):
    y = 400 + i * 140
    s5.add(T(920, y, 620, 56, num, 44, INK, True, SANS, lh=1.0))
    s5.add(T(ux, y + 6, 80, 30, unit, 18, GREEN, True, SANS))
    s5.add(T(920, y + 54, 540, 28, label, 18, MUTED, False, SANS))
    if i < 2:
        s5.add(L(920, y + 104, 1440, y + 104, LINE, 1))

# ---------------- 06 seven zones ----------------
s6 = Slide(notes="七分区不是装饰。迎宾、仪式、宴会、茶歇、合影、后勤、备场，各有各的通道要求。三条流线先画主路线，再补支线。2D 和 3D 看的是同一份数据。")
s6.add(*header(6), kicker("SEVEN ZONES / THREE ROUTES"))
s6.add(h2("七分区，三条流线", 132, 56), sub("2D 与 3D 是同一份数据，改一处，两边一起动", 208, 24))
# site
s6.add(R(96, 270, 900, 470, "#F1EFE4", 4, stroke="#BFC9B2", sw=1.5))
zones = [
    (116, 290, 210, 96, "迎宾", "#DCE6C9"),
    (116, 402, 270, 180, "仪式", "#D3DFC0"),
    (406, 290, 320, 292, "宴会", "#E4EAD4"),
    (746, 290, 230, 110, "茶歇", "#DCE6C9"),
    (746, 416, 230, 100, "合影", "#E4EAD4"),
    (406, 600, 180, 120, "后勤", "#D3DFC0"),
    (606, 600, 170, 120, "备场", "#DCE6C9"),
]
for (x, y, w, h, name, fill) in zones:
    s6.add(R(x, y, w, h, fill, 4, stroke="#FFFFFF88", sw=1))
    s6.add(T(x + 14, y + 12, w - 24, 30, name, 20, DEEP, True, SANS))
# routes
routes = [
    [(180, 730), (200, 610), (300, 560), (430, 520), (740, 500)],
    [(690, 730), (690, 640), (760, 570), (900, 520)],
    [(870, 720), (870, 560), (860, 430), (980, 360)],
]
for pts in routes:
    for a, b in zip(pts, pts[1:]):
        s6.add(L(a[0], a[1], b[0], b[1], "#6F8F52", 2.2, dash=True))
s6.add(T(116, 756, 860, 24, "实线分区 · 虚线流线；分区与流线为示意", 14, MUTED, False, SANS))
s6.add(I(1040, 270, 464, 470, "scene07-3x4.jpg", radius=4))
s6.add(T(1058, 700, 300, 24, "3D 视角 · 演示场景", 13, "#FFFFFF", False, SANS))

# ---------------- 07 agent ----------------
s7 = Slide(notes="它不会直接动你的画布。先出一张提案卡，半透明是候选，线框是原位，你点确认才写进去。移动两米，实测就是两米，残差为零。")
s7.add(*header(7), kicker("PROPOSE / PREVIEW / CONFIRM"))
s7.add(h2("先提案，人确认，才落盘", 132, 56), sub("Agent 改的是候选，不是你的画布", 208, 24))
steps = [("01", "提案", "说「把共创桌往西挪 2 米」"), ("02", "预览", "半透明候选，线框标原位"), ("03", "确认", "人点确认，才写入画布")]
for i, (num, title, desc) in enumerate(steps):
    y = 300 + i * 130
    s7.add(R(96, y, 52, 52, PAPER, 26, stroke=GREEN, sw=2))
    s7.add(T(96, y + 11, 52, 28, num, 15, GREEN, True, SANS, align="center"))
    s7.add(T(172, y - 2, 420, 36, title, 28, INK, True, SANS))
    s7.add(T(172, y + 38, 500, 34, desc, 18, MUTED, False, SANS))
    if i < 2:
        s7.add(L(122, y + 58, 122, y + 124, LINE, 1.5))
s7.add(R(96, 700, 600, 64, "#EDF1E3", 8))
s7.add(T(118, 716, 560, 36, "Δx = −2.000 m · 0 残差 · 可撤销", 22, DEEP, True, SANS))
s7.add(I(748, 170, 756, 610, "ui-proposal.jpg", radius=4))
s7.add(R(748, 170, 756, 610, "#00000000", 4, stroke="#C9D3BC", sw=1.5))
s7.add(T(770, 786, 540, 24, "界面实拍 · 2026-11-19 · 示例场地", 13, MUTED, False, SANS))

# ---------------- 08 delivery ----------------
s8 = Slide(notes="客户拿到的是图册，执行拿到的是清单和 DXF。清单件数和画布一致，平面能直接进 CAD。分享链接是自包含快照，未登录也能开。")
s8.add(*header(8), kicker("DELIVERABLES"))
s8.add(h2("交付不是一张截图", 132, 56), sub("图册、清单、平面、只读链接", 208, 24))
# card A
s8.add(R(96, 286, 380, 440, WHITE, 6, stroke="#DDE3D2", sw=1))
s8.add(I(110, 300, 352, 230, "scene07-3x4.jpg", radius=3))
s8.add(T(116, 550, 340, 34, "机位图册", 26, INK, True, SANS))
s8.add(T(116, 592, 340, 60, "4 机位 + 离线 HTML\n客户在手机上翻", 17, MUTED, False, SANS, lh=1.5))
s8.add(T(116, 676, 340, 26, "PDF / HTML", 13, GREEN, True, SANS, ls=1))
# card B
s8.add(R(516, 306, 380, 420, WHITE, 6, stroke="#DDE3D2", sw=1))
s8.add(T(540, 328, 330, 34, "物料清单", 26, INK, True, SANS))
s8.add(T(540, 372, 330, 26, "CSV · 件数 / 品类 / 尺寸", 14, MUTED, False, SANS))
for j in range(6):
    y = 420 + j * 42
    s8.add(L(540, y, 872, y, "#E3E7DA", 1))
    s8.add(T(540, y + 8, 120, 24, ["迎宾牌", "拱门", "餐桌", "花艺", "灯光", "签到台"][j], 15, INK, False, SANS))
    s8.add(T(690, y + 8, 60, 24, ["2", "1", "8", "12", "6", "1"][j], 15, GREEN, True, SANS, align="right"))
    s8.add(T(760, y + 8, 90, 24, ["1.2 m", "3.0 m", "1.8 m", "0.4 m", "0.3 m", "1.6 m"][j], 14, MUTED, False, SANS, align="right"))
# card C
s8.add(R(936, 286, 330, 440, WHITE, 6, stroke="#DDE3D2", sw=1))
s8.add(T(958, 308, 290, 34, "DXF 平面", 26, INK, True, SANS))
s8.add(T(958, 350, 290, 24, "按比例 · 可进 CAD", 14, MUTED, False, SANS))
s8.add(R(972, 396, 258, 250, "#F4F2E8", 2, stroke="#C9D3BC", sw=1))
for j in range(4):
    s8.add(L(990, 420 + j * 52, 1210, 420 + j * 52, "#B9C6AA", 1))
for j in range(5):
    s8.add(L(1000 + j * 46, 410, 1000 + j * 46, 640, "#B9C6AA", 1))
s8.add(R(1030, 470, 120, 70, "#00000000", 1, stroke=GREEN, sw=2))
s8.add(T(958, 676, 290, 24, "1:100 · 米制", 13, GREEN, True, SANS, ls=1))
# QR block
s8.add(R(1300, 300, 204, 300, WHITE, 6, stroke="#DDE3D2", sw=1))
s8.add(I(1322, 322, 160, 160, "qr.png"))
s8.add(T(1312, 496, 180, 26, "751 字符", 20, INK, True, SANS, align="center"))
s8.add(T(1306, 528, 192, 52, "未登录可开\n编辑控件 0", 14, MUTED, False, SANS, align="center", lh=1.5))

# ---------------- 09 tech stack ----------------
s9 = Slide(notes="群核这两块技术不是挂名。Aholo 把手机拍的东西变成能进画布的场地；Lux3D 把一句描述变成能落位的 GLB。少一个，你就只剩卫星图和想象力。")
s9.add(R(0, 0, 1600, 900, "#1E2A20"))
s9.add(*header(9, dark=True), kicker("TECH STACK", "#C9DCB1"))
s9.add(h2("群核技术栈用在哪", 138, 58, "#FFFFFF"))
s9.add(sub("Aholo 重建场地，Lux3D 生成物料", 220, 24, "#C9D4BC"))
flows = [
    ("手机采集", "照片 / 视频", 300),
    ("Aholo Reality", "3DGS 重建", 640),
    (".spz / .ply", "三档 LOD", 980),
]
for i, (title, desc, x) in enumerate(flows):
    s9.add(R(x, 330, 260, 92, "#2B3A2B", 8, stroke="#5F7355", sw=1))
    s9.add(T(x + 20, 346, 220, 30, title, 20, "#FFFFFF", True, SANS))
    s9.add(T(x + 20, 380, 220, 26, desc, 14, "#B9C6AA", False, SANS))
    if i < 2:
        s9.add(L(x + 260, 376, x + 330, 376, "#8FA97A", 2))
        s9.add(T(x + 286, 348, 30, 20, "→", 18, "#8FA97A", True, SANS))
flows2 = [("一句描述", "物料需求", 300), ("Lux3D", "生成 GLB", 640), ("物料库", "529 件 GLB", 980)]
for i, (title, desc, x) in enumerate(flows2):
    s9.add(R(x, 500, 260, 92, "#2B3A2B", 8, stroke="#5F7355", sw=1))
    s9.add(T(x + 20, 516, 220, 30, title, 20, "#FFFFFF", True, SANS))
    s9.add(T(x + 20, 550, 220, 26, desc, 14, "#B9C6AA", False, SANS))
    if i < 2:
        s9.add(L(x + 260, 546, x + 330, 546, "#8FA97A", 2))
        s9.add(T(x + 286, 518, 30, 20, "→", 18, "#8FA97A", True, SANS))
s9.add(R(1290, 380, 170, 170, GREEN, 85))
s9.add(L(1240, 376, 1300, 432, "#8FA97A", 2))
s9.add(L(1240, 546, 1300, 500, "#8FA97A", 2))
s9.add(T(1290, 408, 170, 30, "画布", 22, "#FFFFFF", True, SANS, align="center"))
s9.add(T(1284, 444, 182, 26, "同一份数据", 13, "#EAF0DD", False, SANS, align="center"))
s9.add(T(96, 690, 1380, 40, "少一个，你就只剩卫星图和想象力，摆位还是靠猜。", 26, "#E7EAD9", False, SERIF))
s9.add(T(96, 760, 1200, 24, "群核技术栈 · 评分权重 30%", 13, "#9FB08E", False, SANS, ls=1.2))

# ---------------- 10 numbers ----------------
s10 = Slide(notes="这三个数字都能复核。斜场贴地残差 0.0 毫米，69 件布置 0 件超差，分享链接 751 字符、未登录能开。我们不太会说精准，就把这三个数放在这儿。")
s10.add(*header(10), kicker("CHECKABLE NUMBERS"))
s10.add(h2("三个可以复核的数字", 138, 58), sub("不靠形容词，靠实测", 220, 26))
nums = [
    ("0.0", "mm", "3° 斜场贴地残差", "几何基线实测，可复跑"),
    ("0/69", "件", "69 件布置超差数", "0 件超差，贴地与朝向一致"),
    ("751", "字符", "只读分享链接长度", "未登录可开，编辑控件 0"),
]
for i, (num, unit, label, desc, ux) in enumerate([
    ("0.0", "mm", "3° 斜场贴地残差", "几何基线实测，可复跑", 200),
    ("0/69", "件", "69 件布置超差数", "0 件超差，贴地与朝向一致", 300),
    ("751", "字符", "只读分享链接长度", "未登录可开，编辑控件 0", 260),
]):
    x = 96 + i * 486
    s10.add(T(x, 320, 440, 150, num, 118, INK, True, SANS, lh=1.0))
    s10.add(T(x + ux, 400, 100, 40, unit, 24, GREEN, True, SANS))
    s10.add(L(x, 500, x + 140, 500, GREEN, 3))
    s10.add(T(x, 530, 420, 40, label, 26, INK, True, SANS))
    s10.add(T(x, 580, 420, 70, desc, 18, MUTED, False, SANS, lh=1.6))
s10.add(T(96, 760, 1408, 40, "谁来都可以复跑；口径见 docs/04、AGENTS.md。", 20, DEEP, False, SERIF, align="center"))

# ---------------- 11 boundary ----------------
s11 = Slide(notes="这条边界是我们自己划的。3DGS 很好看，但它不是尺子；量尺和碰撞得靠矢量壳和 GLB。采集不到 50 分，我们判定重采，不硬做。分享页现在还是布局示意，真实环境在修。")
s11.add(*header(11), kicker("BOUNDARIES"))
s11.add(h2("我们主动划的边界", 132, 56), sub("3DGS 只给观感，不给精确几何", 208, 24))
s11.add(T(96, 320, 580, 180, "看起来对，\n不等于量得准。", 54, INK, False, SERIF, lh=1.3))
s11.add(T(96, 520, 560, 80, "量尺与碰撞由矢量壳和 GLB 承担；\n3DGS 负责好看，不负责尺寸。", 21, MUTED, False, SANS, lh=1.7))
# score bar
s11.add(T(748, 300, 700, 30, "采集评分闸", 18, GREEN, True, SANS, ls=1.4))
s11.add(R(748, 350, 700, 18, "#E3E7DA", 9))
s11.add(R(748, 350, 343, 18, "#C9D3BC", 9))
s11.add(L(1091, 332, 1091, 386, "#B85C4A", 3))
s11.add(T(748, 392, 120, 24, "0", 14, MUTED, False, SANS))
s11.add(T(1000, 392, 90, 24, "49 分", 16, "#B85C4A", True, SANS))
s11.add(T(1080, 420, 140, 22, "50 分重采线", 13, "#B85C4A", False, SANS))
s11.add(T(1390, 392, 60, 24, "100", 14, MUTED, False, SANS, align="right"))
rows = [("合格样本", "180 张 / 3 层 / 330° = 100 分", GREEN),
        ("西湖现有", "24 张 / 102.6° = 49 分，判定重采", "#B85C4A"),
        ("分享页", "目前是布局示意，真实环境修复中", "#8A6A3A"),
        ("演示资产", "宴会厅 / 干跑重建必须标「演示」", "#8A6A3A")]
for i, (k, v, color) in enumerate(rows):
    y = 460 + i * 62
    s11.add(T(748, y, 110, 30, k, 17, MUTED, False, SANS))
    s11.add(T(870, y, 580, 30, v, 18, color, True, SANS))
    if i < 3:
        s11.add(L(748, y + 42, 1440, y + 42, "#E3E7DA", 1))
s11.add(T(748, 736, 700, 30, "边界不是免责，是交付前的验收条件。", 18, DEEP, False, SANS))

# ---------------- 12 roadmap ----------------
s12 = Slide(notes="还剩四件事。分享丢件和分享页没有真实背景，这两件正在修；标定入口和自然语言的缩放、数量，排在下一步。我们不在路线图上写日期，写完就得兑现。")
s12.add(*header(12), kicker("ROADMAP"))
s12.add(h2("还差哪几步", 132, 56), sub("先修分享，再补标定与精确编辑", 208, 24))
cards = [
    ("G2", "分享丢件", "含本机库件会静默少件；分享前检测并明确提示。", "正在修", True, 96, 280),
    ("G5", "分享页缺真实环境", "补 3DGS 背景与物料表；没有环境时明确标「平面预览」。", "正在修", True, 604, 280),
    ("G4", "标定入口未暴露", "已知长度校准、误差 ≤2%、刷新保留。", "下一步", False, 96, 520),
    ("G6", "缩放与数量会算错", "「放大 10%」当前算成 0.2×；「加两盏」只加 1 盏。", "下一步", False, 604, 520),
]
for (code, title, desc, status, active, x, y) in cards:
    s12.add(R(x, y, 460, 190, WHITE if not active else "#F1F4E8", 8, stroke="#D6DEC9", sw=1))
    s12.add(T(x + 24, y + 20, 60, 26, code, 14, GREEN, True, SANS, ls=1))
    s12.add(T(x + 24, y + 50, 300, 34, title, 24, INK, True, SANS))
    s12.add(T(x + 24, y + 96, 400, 60, desc, 15, MUTED, False, SANS, lh=1.55))
    s12.add(R(x + 340, y + 20, 96, 32, GREEN if active else WHITE, 16, stroke=None if active else GREEN, sw=1))
    s12.add(T(x + 340, y + 26, 96, 22, status, 12, "#FFFFFF" if active else GREEN, True, SANS, align="center"))
s12.add(T(1120, 520, 380, 150, "不写日期。\n写完就得兑现；\n宁可只讲顺序。", 24, DEEP, False, SERIF, lh=1.6))

# ---------------- 13 scenarios ----------------
s13 = Slide(notes="婚礼是最难的一类，分区多、流线复杂、还讲究好看。同一套东西换到企业活动和场地招商也能用。场景变，工作流不变。")
s13.add(*header(13), kicker("SCENARIOS"))
s13.add(h2("同一套工作流，三个场景", 132, 56), sub("婚礼、企业活动、场地招商", 208, 24))
cards = [
    ("婚礼", "七分区与宾客流线", "scene07-3x4.jpg", "80 人 / 8 桌 · 演示场景"),
    ("企业活动", "签到、主会场、疏散", "scene02-3x4.jpg", "发布会 / 年会 · 示意"),
    ("场地招商", "把空场变成可售方案", "scene09-3x4.jpg", "展厅 / 园区 · 示意"),
]
for i, (title, desc, img, note) in enumerate(cards):
    x = 96 + i * 482
    s13.add(I(x, 290, 440, 380, img, radius=5))
    s13.add(T(x, 700, 440, 36, title, 26, INK, True, SANS))
    s13.add(T(x, 742, 440, 28, desc, 17, MUTED, False, SANS))
    s13.add(T(x, 784, 440, 24, note, 12, GREEN, False, SANS, ls=0.6))

# ---------------- 14 end ----------------
s14 = Slide(notes="二维码里是一个只读方案，不用登录。想试自己的场地，采集 200 张起，我们有评分闸，先判断能不能重建，再谈方案。")
s14.add(I(760, 0, 840, 900, "scene07-right.jpg"))
s14.add(*header(14, no_footer=True))
s14.add(T(96, 150, 600, 30, "SCAN / TRY", 18, GREEN, True, SANS, ls=3))
s14.add(T(96, 196, 620, 160, "扫码，\n走进去看", 72, INK, True, SANS, lh=1.12))
s14.add(T(96, 370, 560, 60, "只读方案，未登录可开；\n也可以带自己的场地来试。", 22, DEEP, False, SANS, lh=1.6))
s14.add(R(96, 430, 280, 280, WHITE, 8, stroke="#D6DEC9", sw=1))
s14.add(I(116, 450, 240, 240, "qr.png"))
s14.add(T(96, 744, 620, 28, "采集 200 张起 · 先过评分闸 · 再谈方案", 18, GREEN, True, SANS, ls=0.6))
s14.add(T(96, 786, 600, 26, "https://scendance.lilicoding.space", 15, MUTED, False, SANS))
s14.add(T(96, 820, 600, 26, "演示场景 · 示意", 13, MUTED, False, SANS))

slides = [s1, s2, s3, s4, s5, s6, s7, s8, s9, s10, s11, s12, s13, s14]

if __name__ == "__main__":
    render_pdf(slides, OUT / "02-主deck-14页.pdf", OUT / "02-主deck-14页.html")
    write_pptx(slides, OUT / "02-主deck-14页.pptx")
    for i, s in enumerate(slides, 1):
        render_png(s, PREVIEW / f"slide-{i:02d}.png")
