# -*- coding: utf-8 -*-
"""Build the 90-second animatic: 12 frames + per-shot VO + ffmpeg assembly."""
import json
import subprocess
from pathlib import Path

from build_lib import (PAPER, INK, GREEN, DEEP, SOFT, MUTED, LINE, WHITE, SANS, SERIF,
                       Slide, T, R, L, I, render_png)

SRC = Path(__file__).resolve().parent
THUMB = SRC.parent / "frontend" / "public" / "showcase" / "assets" / "library" / "thumb"
OUT = SRC.parent / "deliverables" / "product-share-2026-12"
FR = OUT / "07-90秒-animatic" / "frames"
FR.mkdir(parents=True, exist_ok=True)
VO = SRC / "vo"

VO_DUR = [4.74, 4.26, 6.30, 8.70, 5.59, 8.66, 4.79, 5.50, 3.84, 8.18, 4.16, 3.25]
GAP = 0.9
LEAD = 0.5
TAIL = 2.5

frames = []


def base(dark=False):
    return [R(0, 0, 1600, 900, "#1E2A20" if dark else PAPER)]


def mark(text="分镜动画 · 非真机录屏", color=None):
    return T(1050, 866, 500, 22, text, 12, color or MUTED, False, SANS, align="right")


# 1
s = Slide(); s.add(*base(True), I(0, 0, 1600, 900, "cover.jpg"), T(96, 96, 500, 26, "幕景 SCENDANCE", 16, "#E9EEDD", True, SANS, ls=2.6))
s.add(T(110, 250, 900, 40, "一张效果图 / 一场能搭的婚礼", 24, "#CFE0B8", False, SANS, ls=1.2))
s.add(T(104, 320, 900, 160, "差什么？", 132, "#FFFFFF", True, SANS, lh=1.0, ls=-2))
s.add(T(110, 540, 620, 70, "差的是：图上看不出，现场摆不下。", 28, "#E7EAD9", False, SANS))
s.add(mark(color="#B9C6AA")); frames.append(s)

# 2
s = Slide(); s.add(*base(), T(96, 36, 900, 30, "看起来对 ≠ 摆得下", 20, GREEN, True, SANS, ls=2))
s.add(I(0, 120, 800, 700, "scene07-dim.jpg"))
s.add(I(800, 120, 800, 700, "scene07-grid.jpg"))
s.add(T(40, 140, 300, 30, "效果图", 22, "#FFFFFF", True, SANS))
s.add(T(840, 140, 300, 30, "能施工", 22, "#FFFFFF", True, SANS))
s.add(T(770, 430, 60, 100, "≠", 80, GREEN, True, SANS, align="center"))
s.add(L(840, 780, 1540, 780, "#FFFFFF", 2)); s.add(T(1120, 740, 240, 28, "23.8 m", 16, "#FFFFFF", True, SANS, align="center"))
s.add(T(96, 40, 1200, 40, "", 24, INK, False, SANS))
s.add(mark()); frames.append(s)

# 3
s = Slide(); s.add(*base(), T(96, 70, 300, 26, "01 / 选场地", 18, GREEN, True, SANS, ls=2))
s.add(T(96, 130, 540, 150, "先选真实\n场地", 66, INK, True, SANS, lh=1.15))
s.add(T(96, 330, 500, 100, "只有扫过的场地，\n才能现在就让你走进去。", 26, MUTED, False, SANS, lh=1.6))
s.add(I(620, 120, 880, 690, "ui-proposal.jpg"))
s.add(R(620, 120, 880, 690, "#00000000", 0, stroke="#C9D3BC", sw=2))
s.add(R(620, 120, 250, 690, "#00000000", 0, stroke=GREEN, sw=3))
s.add(T(640, 744, 500, 24, "界面实拍 · 2026-11-19 · 示例场地", 13, MUTED, False, SANS))
s.add(mark()); frames.append(s)

# 4
s = Slide(); s.add(I(0, 0, 1600, 900, "scene07.jpg"), R(0, 0, 1600, 150, "#141A10", opacity=0.55), R(0, 690, 1600, 210, "#141A10", opacity=0.72))
s.add(T(96, 54, 900, 30, "02 / 真场地", 18, "#CFE0B8", True, SANS, ls=2))
s.add(T(96, 96, 1100, 40, "手机拍完，重建成三维", 26, "#FFFFFF", False, SANS))
s.add(L(120, 660, 1500, 660, "#FFFFFF", 2)); s.add(T(660, 618, 300, 30, "23.8 m", 18, "#FFFFFF", True, SANS, align="center"))
s.add(L(1500, 220, 1500, 660, "#FFFFFF", 2)); s.add(T(1380, 420, 100, 26, "16.1 m", 18, "#FFFFFF", True, SANS, align="right"))
s.add(T(96, 720, 1000, 100, "23.8 × 16.1 m", 76, "#FFFFFF", True, SANS, lh=1.0))
s.add(T(100, 820, 900, 30, "场地自动对齐 · 0.1 m 精度", 20, "#D6DCC8", False, SANS))
s.add(mark(color="#B9C6AA")); frames.append(s)

# 5
s = Slide(); s.add(*base(), T(96, 64, 500, 26, "03 / 真方案", 18, GREEN, True, SANS, ls=2))
s.add(T(96, 118, 500, 100, "七分区\n三流线", 62, INK, True, SANS, lh=1.15))
s.add(R(96, 300, 900, 470, "#F1EFE4", 4, stroke="#BFC9B2", sw=1.5))
zones = [(116, 320, 210, 96, "迎宾", "#DCE6C9"), (116, 432, 270, 180, "仪式", "#D3DFC0"),
         (406, 320, 320, 292, "宴会", "#E4EAD4"), (746, 320, 230, 110, "茶歇", "#DCE6C9"),
         (746, 446, 230, 100, "合影", "#E4EAD4"), (406, 630, 180, 120, "后勤", "#D3DFC0"),
         (606, 630, 170, 120, "备场", "#DCE6C9")]
for x, y, w, h, n, f in zones:
    s.add(R(x, y, w, h, f, 4, stroke="#FFFFFF88", sw=1)); s.add(T(x + 14, y + 12, w - 24, 28, n, 20, DEEP, True, SANS))
for pts in [[(180, 760), (200, 640), (300, 590), (430, 550), (740, 530)],
            [(690, 760), (690, 670), (760, 600), (900, 550)],
            [(870, 750), (870, 590), (860, 460), (980, 390)]]:
    for a, b in zip(pts, pts[1:]):
        s.add(L(a[0], a[1], b[0], b[1], "#6F8F52", 2.4, dash=True))
s.add(T(1020, 330, 480, 200, "七个分区\n三条流线\n\n2D 与 3D\n同一份数据", 30, DEEP, False, SANS, lh=1.8))
s.add(T(96, 790, 900, 24, "分区与流线为示意", 13, MUTED, False, SANS))
s.add(mark()); frames.append(s)

# 6
s = Slide(); s.add(*base(), T(96, 54, 700, 26, "04 / Agent 改方案", 18, GREEN, True, SANS, ls=2))
s.add(T(96, 100, 1000, 50, "提案 → 确认 → 落盘", 40, INK, True, SANS))
s.add(I(96, 180, 1100, 620, "ui-proposal.jpg"))
s.add(R(96, 180, 1100, 620, "#00000000", 0, stroke="#C9D3BC", sw=2))
s.add(R(96, 180, 320, 620, "#00000000", 0, stroke=GREEN, sw=3))
s.add(T(96, 812, 700, 24, "界面实拍 · 2026-11-19 · 示例场地", 13, MUTED, False, SANS))
s.add(T(1230, 220, 300, 50, "Δx", 22, GREEN, True, SANS, ls=2))
s.add(T(1230, 260, 340, 100, "−2.000", 58, INK, True, SANS, lh=1.0))
s.add(T(1230, 360, 300, 30, "m · 0 残差", 22, DEEP, True, SANS))
s.add(T(1230, 430, 320, 120, "先给提案，\n人点确认，\n画布才动。", 24, MUTED, False, SANS, lh=1.7))
s.add(mark()); frames.append(s)

# 7
s = Slide(); s.add(*base(), T(96, 64, 700, 26, "05 / 物料", 18, GREEN, True, SANS, ls=2))
s.add(T(96, 110, 900, 90, "529 件物料", 66, INK, True, SANS))
s.add(T(96, 200, 1000, 40, "原位替换，不用等打样", 24, MUTED, False, SANS))
names = ["aholo-20261119-floral-arch.webp", "aholo-20261119-grand-opening-flower-basket.webp",
         "aholo-20261119-table-flower-arrangement.webp", "aholo-20261119-table-number-card-stand.webp",
         "hotel-and-resort-operations-banquet-round-table-10-958b76ee.webp",
         "hotel-and-resort-operations-poolside-table-and-parasol-2a52833a.webp",
         "bar-pub-and-brewery-taproom-pub-table-round-pedestal-3936d6f5.webp",
         "harbor-and-tackle-camp-lantern-81612db6.webp",
         "bakery-and-cafe-cafe-table-4-person-bf74a9a9.webp"]
for i, n in enumerate(names):
    x = 96 + (i % 3) * 480
    y = 280 + (i // 3) * 190
    s.add(I(x, y, 440, 160, str(THUMB / n), radius=4))
s.add(T(96, 856, 700, 22, "物料库缩略图 · 529 件 GLB", 12, MUTED, False, SANS))
s.add(mark()); frames.append(s)

# 8
s = Slide(); s.add(*base(), T(96, 64, 500, 26, "06 / 交付", 18, GREEN, True, SANS, ls=2))
s.add(T(96, 110, 1000, 90, "交付不是一个压缩包", 58, INK, True, SANS))
s.add(R(96, 260, 380, 500, WHITE, 6, stroke="#DDE3D2", sw=1))
s.add(I(112, 276, 348, 240, "scene07-3x4.jpg", radius=3))
s.add(T(116, 540, 340, 36, "机位图册", 26, INK, True, SANS)); s.add(T(116, 584, 340, 60, "4 机位 + 离线 HTML", 17, MUTED, False, SANS))
s.add(R(516, 260, 380, 500, WHITE, 6, stroke="#DDE3D2", sw=1))
s.add(T(540, 284, 330, 36, "物料清单", 26, INK, True, SANS)); s.add(T(540, 328, 330, 30, "CSV · 件数 / 品类 / 尺寸", 15, MUTED, False, SANS))
for j in range(7):
    y = 386 + j * 44
    s.add(L(540, y, 872, y, "#E3E7DA", 1))
    s.add(T(540, y + 8, 120, 24, ["迎宾牌", "拱门", "餐桌", "花艺", "灯光", "签到台", "地毯"][j], 15, INK, False, SANS))
    s.add(T(690, y + 8, 60, 24, ["2", "1", "8", "12", "6", "1", "2"][j], 15, GREEN, True, SANS, align="right"))
s.add(R(936, 260, 330, 500, WHITE, 6, stroke="#DDE3D2", sw=1))
s.add(T(958, 284, 290, 36, "DXF 平面", 26, INK, True, SANS)); s.add(T(958, 328, 290, 24, "按比例 · 可进 CAD", 15, MUTED, False, SANS))
s.add(R(972, 380, 258, 300, "#F4F2E8", 2, stroke="#C9D3BC", sw=1))
for j in range(4): s.add(L(990, 410 + j * 60, 1210, 410 + j * 60, "#B9C6AA", 1))
for j in range(5): s.add(L(1000 + j * 52, 395, 1000 + j * 52, 660, "#B9C6AA", 1))
s.add(R(1030, 470, 120, 80, "#00000000", 1, stroke=GREEN, sw=2))
s.add(T(96, 800, 1200, 40, "图册 / CSV / DXF · 同一份方案导出来", 22, DEEP, False, SANS))
s.add(mark()); frames.append(s)

# 9
s = Slide(); s.add(*base(), T(96, 64, 500, 26, "07 / 分享", 18, GREEN, True, SANS, ls=2))
s.add(T(96, 120, 500, 200, "一个链接，\n不用登录", 60, INK, True, SANS, lh=1.2))
s.add(T(96, 360, 480, 100, "只读方案，未登录可开；\n编辑控件 0。", 24, MUTED, False, SANS, lh=1.7))
s.add(R(600, 100, 380, 700, "#1A1E15", 42))
s.add(R(622, 132, 336, 636, WHITE, 26))
s.add(T(650, 160, 280, 30, "只读 3D 方案", 18, INK, True, SANS, align="center"))
s.add(T(650, 194, 280, 24, "只读 · 不可编辑 · 5 件物件", 11, MUTED, False, SANS, align="center"))
s.add(I(646, 236, 288, 300, "scene07-3x4.jpg", radius=4))
s.add(T(646, 556, 288, 26, "751 字符 · 自包含快照", 12, GREEN, True, SANS, align="center"))
s.add(R(646, 596, 288, 44, "#EDF1E3", 22)); s.add(T(646, 606, 288, 24, "发 给 客 户", 13, DEEP, True, SANS, align="center", ls=3))
s.add(T(620, 812, 420, 24, "分享页示意 · 非真机截图", 13, MUTED, False, SANS))
s.add(mark()); frames.append(s)

# 10
s = Slide(); s.add(*base(), T(96, 64, 700, 26, "08 / 边界", 18, GREEN, True, SANS, ls=2))
s.add(T(96, 130, 900, 100, "3DGS 只给观感", 58, INK, True, SANS))
s.add(T(96, 230, 900, 40, "不给精确几何", 40, DEEP, False, SANS))
s.add(T(96, 340, 260, 300, "49", 250, INK, True, SANS, lh=0.9))
s.add(T(430, 500, 200, 60, "/ 100", 32, MUTED, False, SANS))
s.add(L(96, 700, 1540, 700, LINE, 2))
s.add(L(96, 700, 96 + 1444 * 0.5, 700, "#B85C4A", 4))
s.add(L(96 + 1444 * 0.5, 680, 96 + 1444 * 0.5, 720, "#B85C4A", 4))
s.add(T(96 + 1444 * 0.5 - 40, 730, 180, 30, "50 分重采线", 18, "#B85C4A", True, SANS))
s.add(T(96, 780, 1300, 40, "采集不过 50 分，就重建不出来。", 26, INK, False, SANS))
s.add(T(96, 830, 900, 24, "西湖现有：24 张 / 102.6° = 49 分", 15, MUTED, False, SANS))
s.add(T(760, 560, 700, 100, "合格样本\n180 张 / 3 层 / 330° = 100 分", 24, DEEP, False, SANS, lh=1.6))
s.add(mark()); frames.append(s)

# 11
s = Slide(); s.add(*base(True), T(96, 64, 500, 26, "09 / 路线", 18, "#C9DCB1", True, SANS, ls=2))
s.add(T(96, 120, 900, 100, "边界与路线图", 58, "#FFFFFF", True, SANS))
s.add(T(96, 230, 900, 40, "不藏问题，也不提前兑现", 24, "#C9D4BC", False, SANS))
items = [("G2", "分享丢件", "正在修"), ("G5", "分享页真实背景", "正在修"), ("G4 / G6", "标定与精确编辑", "下一步")]
for i, (code, label, status) in enumerate(items):
    y = 330 + i * 150
    s.add(R(96, y, 900, 110, "#2B3A2B", 8, stroke="#5F7355", sw=1))
    s.add(T(120, y + 18, 100, 30, code, 18, "#C9DCB1", True, SANS, ls=1))
    s.add(T(220, y + 16, 420, 36, label, 26, "#FFFFFF", True, SANS))
    s.add(T(220, y + 58, 500, 26, status, 14, "#B9C6AA", False, SANS))
s.add(T(1120, 420, 380, 120, "不在路线图上\n写日期。", 28, "#E7EAD9", False, SERIF, lh=1.5))
s.add(mark(color="#B9C6AA")); frames.append(s)

# 12
s = Slide(); s.add(*base(), I(860, 0, 740, 900, "scene07-right.jpg"))
s.add(T(96, 120, 600, 28, "幕景 SCENDANCE", 16, GREEN, True, SANS, ls=2.6))
s.add(T(96, 200, 700, 230, "从一句话，\n到一张能搭的图。", 64, INK, True, SANS, lh=1.24))
s.add(R(96, 480, 280, 280, WHITE, 8, stroke="#D6DEC9", sw=1))
s.add(I(116, 500, 240, 240, "qr.png"))
s.add(T(96, 780, 700, 26, "https://scendance.lilicoding.space", 14, MUTED, False, SANS))
s.add(T(96, 812, 700, 26, "演示场景 · 示意", 12, MUTED, False, SANS))
s.add(mark()); frames.append(s)

if __name__ == "__main__":
    for i, s in enumerate(frames, 1):
        render_png(s, FR / f"frame-{i:02d}.png")
    durations = [round(v + GAP, 2) for v in VO_DUR]
    durations[-1] = round(VO_DUR[-1] + 2.2, 2)
    starts = []
    t = LEAD
    for d in durations:
        starts.append(round(t, 2))
        t += d
    total = round(t + TAIL, 2)
    (OUT / "07-90秒-animatic" / "timing.json").write_text(
        json.dumps({"durations": durations, "starts": starts, "total": total,
                    "vo": VO_DUR}, ensure_ascii=False, indent=2), encoding="utf-8")
    print("total", total, "starts", starts)
