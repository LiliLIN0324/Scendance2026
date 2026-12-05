# -*- coding: utf-8 -*-
"""Shared 1600x900 layout primitives: one spec -> HTML/PDF/PNG/PPTX."""
from __future__ import annotations

import html
import os
import shutil
import subprocess
import tempfile
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from PIL import Image
from pptx import Presentation
from pptx.dml.color import RGBColor
from pptx.enum.dml import MSO_LINE_DASH_STYLE
from pptx.enum.shapes import MSO_CONNECTOR, MSO_SHAPE
from pptx.enum.text import MSO_ANCHOR, MSO_AUTO_SIZE, PP_ALIGN
from pptx.oxml.ns import qn
from pptx.util import Emu

ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / "_share_src"
ASSETS = SRC / "assets"

PAPER = "#F7F5ED"
INK = "#26392F"
GREEN = "#6F8F52"
DEEP = "#465C33"
SOFT = "#E7ECD7"
MUTED = "#6A7268"
LINE = "#CFD6C4"
WHITE = "#FFFFFF"

SANS = "Microsoft YaHei"
SERIF = "SimSun"

CHROME = r"C:\Program Files\Google\Chrome\Application\chrome.exe"


def _rgb(hexcolor: str) -> RGBColor:
    h = hexcolor.lstrip("#")
    return RGBColor(int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16))


def _set_alpha(fill_or_line, pct: int):
    """pct 0-100 opacity."""
    if pct >= 100:
        return
    alpha = str(int(pct * 1000))
    xml = fill_or_line._xPr if hasattr(fill_or_line, "_xPr") else None
    # generic: locate solidFill/a:srgbClr
    el = fill_or_line._element if hasattr(fill_or_line, "_element") else None
    if el is None:
        return
    for clr in el.iter(qn("a:srgbClr")):
        a = clr.find(qn("a:alpha"))
        if a is None:
            a = clr.makeelement(qn("a:alpha"), {"val": alpha})
            clr.append(a)
        else:
            a.set("val", alpha)


@dataclass
class El:
    kind: str
    x: float = 0
    y: float = 0
    w: float = 0
    h: float = 0
    text: str = ""
    size: float = 28
    color: str = INK
    bold: bool = False
    font: str = SANS
    align: str = "left"
    valign: str = "top"
    lh: float = 1.4
    ls: float = 0
    opacity: float = 1
    src: str = ""
    cover: bool = True
    radius: float = 0
    fill: str = ""
    stroke: str = ""
    sw: float = 1
    dash: bool = False
    x2: float = 0
    y2: float = 0


def T(x, y, w, h, text, size=28, color=INK, bold=False, font=SANS, align="left",
      valign="top", lh=1.4, ls=0, opacity=1) -> El:
    return El("text", x, y, w, h, text=text, size=size, color=color, bold=bold,
              font=font, align=align, valign=valign, lh=lh, ls=ls, opacity=opacity)


def R(x, y, w, h, fill=SOFT, radius=0, opacity=1, stroke="", sw=1) -> El:
    return El("rect", x, y, w, h, fill=fill, radius=radius, opacity=opacity, stroke=stroke, sw=sw)


def L(x1, y1, x2, y2, color=LINE, width=1, dash=False, opacity=1) -> El:
    return El("line", x1, y1, w=x2, h=y2, color=color, sw=width, dash=dash, opacity=opacity)


def I(x, y, w, h, src, cover=True, radius=0, opacity=1) -> El:
    return El("image", x, y, w, h, src=src, cover=cover, radius=radius, opacity=opacity)


@dataclass
class Slide:
    elements: list[El] = field(default_factory=list)
    notes: str = ""
    label: str = ""

    def add(self, *els: El) -> "Slide":
        self.elements.extend(els)
        return self


# ---------------- HTML ----------------
def _esc(s: str) -> str:
    return html.escape(s).replace("\n", "<br>")


def _el_html(e: El) -> str:
    base = f"position:absolute;left:{e.x}px;top:{e.y}px;width:{e.w}px;height:{e.h}px;"
    if e.kind == "text":
        va = {"top": "flex-start", "middle": "center", "bottom": "flex-end"}[e.valign]
        style = (base + f"display:flex;align-items:{va};"
                 f"font-family:'{e.font}';font-size:{e.size}px;line-height:{e.lh};"
                 f"color:{e.color};font-weight:{700 if e.bold else 400};"
                 f"text-align:{e.align};letter-spacing:{e.ls}px;"
                 f"opacity:{e.opacity};white-space:pre-wrap;")
        return f'<div style="{style}"><div style="width:100%">{_esc(e.text)}</div></div>'
    if e.kind == "rect":
        border = f"border:{e.sw}px solid {e.stroke};" if e.stroke else ""
        return (f'<div style="{base}background:{e.fill};border-radius:{e.radius}px;'
                f"opacity:{e.opacity};{border}box-sizing:border-box;\"></div>")
    if e.kind == "line":
        import math
        dx, dy = e.w - e.x, e.h - e.y
        length = math.hypot(dx, dy)
        ang = math.degrees(math.atan2(dy, dx))
        dash = "border-top:1px dashed" if e.dash else "border-top:1px solid"
        return (f'<div style="position:absolute;left:{e.x}px;top:{e.y}px;width:{length}px;height:0;'
                f"transform:rotate({ang}deg);transform-origin:0 0;"
                f"{dash} {e.color};border-top-width:{e.sw}px;opacity:{e.opacity};\"></div>")
    if e.kind == "image":
        src = Path(e.src)
        if not src.is_absolute():
            src = ASSETS / src
        uri = src.resolve().as_uri()
        fit = "cover" if e.cover else "contain"
        return (f'<div style="{base}overflow:hidden;border-radius:{e.radius}px;opacity:{e.opacity};">'
                f'<img src="{uri}" style="width:100%;height:100%;object-fit:{fit};display:block;">'
                f"</div>")
    return ""


def slide_html(slide: Slide, standalone=True) -> str:
    body = "".join(_el_html(e) for e in slide.elements)
    inner = f'<section class="slide">{body}</section>'
    if not standalone:
        return inner
    return f"""<!doctype html><html><head><meta charset="utf-8">
<style>
@page {{ size: 1600px 900px; margin: 0; }}
html,body{{margin:0;padding:0;background:{PAPER};}}
.slide{{width:1600px;height:900px;position:relative;overflow:hidden;background:{PAPER};
  font-family:'{SANS}';color:{INK};-webkit-font-smoothing:antialiased;}}
</style></head><body>{inner}</body></html>"""


def render_pdf(slides: list[Slide], out_pdf: Path, keep_html: Path | None = None):
    body = "".join(f'<section class="slide">{ "".join(_el_html(e) for e in s.elements) }</section>'
                   for s in slides)
    doc = f"""<!doctype html><html><head><meta charset="utf-8">
<style>
@page {{ size: 1600px 900px; margin: 0; }}
html,body{{margin:0;padding:0;background:{PAPER};}}
.slide{{width:1600px;height:900px;position:relative;overflow:hidden;background:{PAPER};
  font-family:'{SANS}';color:{INK};-webkit-font-smoothing:antialiased;
  page-break-after:always;break-after:page;}}
.slide:last-child{{page-break-after:auto;break-after:auto;}}
</style></head><body>{body}</body></html>"""
    html_path = keep_html or out_pdf.with_suffix(".html")
    html_path.write_text(doc, encoding="utf-8")
    out_pdf.parent.mkdir(parents=True, exist_ok=True)
    profile = tempfile.mkdtemp(prefix="scendance-chrome-")
    try:
        subprocess.run([
            CHROME, "--headless=new", "--disable-gpu", "--hide-scrollbars",
            f"--user-data-dir={profile}", "--no-first-run", "--no-default-browser-check",
            "--no-pdf-header-footer", "--run-all-compositor-stages-before-draw",
            "--virtual-time-budget=5000",
            f"--print-to-pdf={out_pdf}", html_path.resolve().as_uri(),
        ], check=True, capture_output=True)
    finally:
        shutil.rmtree(profile, ignore_errors=True)
    print("PDF", out_pdf, out_pdf.stat().st_size // 1024, "KB")


def render_png(slide: Slide, out_png: Path, w=1600, h=900):
    tmp = out_png.with_suffix(".html")
    tmp.write_text(slide_html(slide), encoding="utf-8")
    out_png.parent.mkdir(parents=True, exist_ok=True)
    profile = tempfile.mkdtemp(prefix="scendance-chrome-")
    try:
        subprocess.run([
            CHROME, "--headless=new", "--disable-gpu", "--hide-scrollbars",
            f"--user-data-dir={profile}", "--no-first-run", "--no-default-browser-check",
            "--force-device-scale-factor=1", f"--window-size={w},{h}",
            "--run-all-compositor-stages-before-draw", "--virtual-time-budget=4000",
            f"--screenshot={out_png}", tmp.resolve().as_uri(),
        ], check=True, capture_output=True)
    finally:
        shutil.rmtree(profile, ignore_errors=True)
    print("PNG", out_png, out_png.stat().st_size // 1024, "KB")


# ---------------- PPTX ----------------
def _add_alpha(shape, pct):
    if pct >= 100:
        return
    try:
        fill = shape.fill
        srgb = fill.fore_color._xFill.find(qn("a:srgbClr"))
        alpha = srgb.makeelement(qn("a:alpha"), {"val": str(int(pct * 1000))})
        srgb.append(alpha)
    except Exception:
        pass


def _set_spacing(run, px):
    if not px:
        return
    rPr = run._r.get_or_add_rPr()
    rPr.set("spc", str(int(px * 75)))


def _pptx_text(slide, e: El):
    box = slide.shapes.add_textbox(Emu(int(e.x * 9525)), Emu(int(e.y * 9525)),
                                   Emu(int(e.w * 9525)), Emu(int(e.h * 9525)))
    tf = box.text_frame
    tf.word_wrap = True
    tf.auto_size = MSO_AUTO_SIZE.NONE
    tf.margin_left = 0
    tf.margin_right = 0
    tf.margin_top = 0
    tf.margin_bottom = 0
    tf.vertical_anchor = {"top": MSO_ANCHOR.TOP, "middle": MSO_ANCHOR.MIDDLE,
                          "bottom": MSO_ANCHOR.BOTTOM}[e.valign]
    lines = e.text.split("\n")
    for i, line in enumerate(lines):
        p = tf.paragraphs[0] if i == 0 else tf.add_paragraph()
        p.alignment = {"left": PP_ALIGN.LEFT, "center": PP_ALIGN.CENTER,
                       "right": PP_ALIGN.RIGHT}[e.align]
        p.line_spacing = e.lh
        run = p.add_run()
        run.text = line
        f = run.font
        f.name = e.font
        f.size = Emu(int(e.size * 0.75 * 12700))
        f.bold = e.bold
        f.color.rgb = _rgb(e.color)
        _set_spacing(run, e.ls)


def _pptx_shape(slide, e: El):
    shape = slide.shapes.add_shape(MSO_SHAPE.ROUNDED_RECTANGLE if e.radius else MSO_SHAPE.RECTANGLE,
                                   Emu(int(e.x * 9525)), Emu(int(e.y * 9525)),
                                   Emu(int(e.w * 9525)), Emu(int(e.h * 9525)))
    if e.radius:
        try:
            shape.adjustments[0] = min(0.5, e.radius / max(1, min(e.w, e.h)))
        except Exception:
            pass
    shape.fill.solid()
    shape.fill.fore_color.rgb = _rgb(e.fill or PAPER)
    if e.stroke:
        shape.line.color.rgb = _rgb(e.stroke)
        shape.line.width = Emu(int(e.sw * 9525))
    else:
        shape.line.fill.background()
    shape.shadow.inherit = False
    if e.text:
        tf = shape.text_frame
        tf.margin_left = 0
        tf.margin_right = 0
        tf.margin_top = 0
        tf.margin_bottom = 0


def _pptx_line(slide, e: El):
    conn = slide.shapes.add_connector(MSO_CONNECTOR.STRAIGHT,
                                      Emu(int(e.x * 9525)), Emu(int(e.y * 9525)),
                                      Emu(int(e.w * 9525)), Emu(int(e.h * 9525)))
    conn.line.color.rgb = _rgb(e.color)
    conn.line.width = Emu(int(e.sw * 9525))
    if e.dash:
        conn.line.dash_style = MSO_LINE_DASH_STYLE.DASH


def _pptx_image(slide, e: El):
    path = Path(e.src)
    if not path.is_absolute():
        path = ASSETS / path
    with Image.open(path) as im:
        iw, ih = im.size
    target = e.w / e.h
    actual = iw / ih
    pic = slide.shapes.add_picture(str(path), Emu(int(e.x * 9525)), Emu(int(e.y * 9525)),
                                   width=Emu(int(e.w * 9525)), height=Emu(int(e.h * 9525)))
    if e.cover:
        if actual > target:
            cut = 1 - target / actual
            pic.crop_left = cut / 2
            pic.crop_right = cut / 2
        elif actual < target:
            cut = 1 - actual / target
            pic.crop_top = cut / 2
            pic.crop_bottom = cut / 2
    if e.radius:
        # rounded crop is approximated with a rounded frame; PPTX pictures cannot be rounded directly
        pass


def write_pptx(slides: list[Slide], out_pptx: Path):
    prs = Presentation()
    prs.slide_width = Emu(1600 * 9525)
    prs.slide_height = Emu(900 * 9525)
    blank = prs.slide_layouts[6]
    for spec in slides:
        s = prs.slides.add_slide(blank)
        bg = s.shapes.add_shape(MSO_SHAPE.RECTANGLE, 0, 0, prs.slide_width, prs.slide_height)
        bg.fill.solid()
        bg.fill.fore_color.rgb = _rgb(PAPER)
        bg.line.fill.background()
        for e in spec.elements:
            if e.kind == "image":
                _pptx_image(s, e)
            elif e.kind == "rect":
                _pptx_shape(s, e)
            elif e.kind == "line":
                _pptx_line(s, e)
            elif e.kind == "text":
                _pptx_text(s, e)
        if spec.notes:
            s.notes_slide.notes_text_frame.text = spec.notes
    prs.save(str(out_pptx))
    print("PPTX", out_pptx, out_pptx.stat().st_size // 1024, "KB")
