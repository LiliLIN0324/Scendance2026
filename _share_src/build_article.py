# -*- coding: utf-8 -*-
"""Render the long-form article Markdown to a print-ready A4 PDF."""
import html
import re
import subprocess
from pathlib import Path

SRC = Path(__file__).resolve().parent
OUT = SRC.parent / "deliverables" / "product-share-2026-12"
MD = (OUT / "12-技术长文.md").read_text(encoding="utf-8")
CHROME = r"C:\Program Files\Google\Chrome\Application\chrome.exe"


def inline(s):
    s = html.escape(s)
    s = re.sub(r"\*\*(.+?)\*\*", r"<strong>\1</strong>", s)
    s = re.sub(r"`(.+?)`", r"<code>\1</code>", s)
    s = re.sub(r"\[(.+?)\]\((.+?)\)", r"<a href='\2'>\1</a>", s)
    return s


def md_to_html(md):
    lines = md.splitlines()
    out, i = [], 0
    # first H1 becomes the cover, skip it in body
    while i < len(lines) and not lines[i].startswith("# "):
        i += 1
    if i < len(lines):
        i += 1
    while i < len(lines):
        line = lines[i].rstrip()
        if not line:
            i += 1
            continue
        if line.startswith("## "):
            out.append(f"<h2>{inline(line[3:])}</h2>")
            i += 1
            continue
        if line.startswith("### "):
            out.append(f"<h3>{inline(line[4:])}</h3>")
            i += 1
            continue
        if line.startswith("> "):
            buf = []
            while i < len(lines) and lines[i].startswith("> "):
                buf.append(lines[i][2:])
                i += 1
            out.append(f"<blockquote>{inline(' '.join(buf))}</blockquote>")
            continue
        if re.match(r"^\d+\.\s", line):
            buf = []
            while i < len(lines) and re.match(r"^\d+\.\s", lines[i]):
                buf.append(f"<li>{inline(re.sub(r'^\d+\.\s', '', lines[i]))}</li>")
                i += 1
            out.append("<ol>" + "".join(buf) + "</ol>")
            continue
        if line.startswith("- "):
            buf = []
            while i < len(lines) and lines[i].startswith("- "):
                buf.append(f"<li>{inline(lines[i][2:])}</li>")
                i += 1
            out.append("<ul>" + "".join(buf) + "</ul>")
            continue
        buf = [line]
        i += 1
        while i < len(lines) and lines[i].strip() and not re.match(r"^(##|###|>|\d+\.\s|- )", lines[i]):
            buf.append(lines[i].strip())
            i += 1
        out.append(f"<p>{inline(''.join(buf))}</p>")
    return "\n".join(out)


BODY = md_to_html(MD)

HTML = f"""<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<title>看起来对，和量得准，是两件事 · 幕景 Scendance</title>
<style>
@page {{ size: A4; margin: 19mm 20mm 17mm; }}
* {{ box-sizing: border-box; }}
body {{ margin:0; color:#26392F; font-family:'SimSun','Songti SC',serif; font-size:11.2pt; line-height:1.92; }}
.cover {{ page-break-after:always; padding-top:16mm; }}
.kicker {{ font-family:'Microsoft YaHei',sans-serif; font-size:8.5pt; letter-spacing:.24em; color:#6F8F52; font-weight:700; }}
h1 {{ font-family:'Microsoft YaHei',sans-serif; font-size:31pt; line-height:1.3; letter-spacing:-.02em; margin:12mm 0 0; font-weight:700; }}
.deck {{ font-family:'Microsoft YaHei',sans-serif; font-size:12.5pt; color:#465C33; line-height:1.8; margin-top:7mm; max-width:145mm; }}
.rule {{ width:26mm; height:3px; background:#6F8F52; margin:12mm 0 7mm; }}
.meta {{ font-family:'Microsoft YaHei',sans-serif; font-size:9pt; color:#6A7268; line-height:2; }}
.cover-art {{ margin-top:18mm; height:72mm; border-radius:3px; background:linear-gradient(135deg,#26392F 0%,#465C33 52%,#6F8F52 100%); position:relative; overflow:hidden; }}
.cover-art:after {{ content:'23.8 × 16.1 m'; position:absolute; right:9mm; bottom:7mm; color:rgba(247,245,237,.92); font-family:'Microsoft YaHei',sans-serif; font-size:18pt; letter-spacing:.02em; }}
.cover-art:before {{ content:''; position:absolute; inset:9mm; border:1px solid rgba(247,245,237,.28); }}
.note {{ font-family:'Microsoft YaHei',sans-serif; font-size:8pt; color:#8A9286; margin-top:5mm; }}
h2 {{ font-family:'Microsoft YaHei',sans-serif; font-size:18pt; line-height:1.45; margin:10mm 0 4mm; page-break-after:avoid; font-weight:700; }}
h2:first-of-type {{ margin-top:0; }}
h3 {{ font-family:'Microsoft YaHei',sans-serif; font-size:13pt; margin:7mm 0 2mm; page-break-after:avoid; }}
p {{ margin:0 0 3.6mm; text-align:justify; text-indent:2em; }}
p:first-of-type {{ text-indent:0; }}
strong {{ font-family:'Microsoft YaHei',sans-serif; font-weight:700; color:#465C33; }}
code {{ font-family:Consolas,monospace; font-size:.9em; background:#EDF1E3; padding:1px 3px; border-radius:2px; }}
blockquote {{ margin:5mm 0; padding:4mm 6mm; border-left:3px solid #6F8F52; background:#F3F5EA; font-family:'Microsoft YaHei',sans-serif; font-size:10.2pt; line-height:1.85; color:#3E4A3D; }}
ul,ol {{ margin:2mm 0 4mm 7mm; padding:0; }} li {{ margin:1.2mm 0; }}
a {{ color:#465C33; }}
.foot {{ margin-top:10mm; padding-top:4mm; border-top:1px solid #CFD6C4; font-family:'Microsoft YaHei',sans-serif; font-size:8pt; color:#8A9286; }}
</style></head><body>
<div class="cover">
  <div class="kicker">SCENDANCE · 技术长文 · 2026</div>
  <h1>看起来对，<br>和量得准，是两件事</h1>
  <div class="deck">3DGS 负责好看，矢量壳和 GLB 负责量得准。这篇讲清楚幕景为什么把「观感」和「几何」分开，以及分开之后，方案怎么才能被交出去。</div>
  <div class="rule"></div>
  <div class="meta">幕景 Scendance · 真实场景 3D 活动空间工作台<br>Aholo 全球 3D AI 黑客松 2026<br>约 3000 字 · 阅读 8 分钟</div>
  <div class="cover-art"></div>
  <div class="note">文中场景均为演示场景 · 示意；数字口径见 docs/04、README.md、AGENTS.md。</div>
</div>
{BODY}
<div class="foot">幕景 Scendance · 看起来对，和量得准，是两件事 · 2026-12</div>
</body></html>"""

html_path = OUT / "12-技术长文.html"
html_path.write_text(HTML, encoding="utf-8")
pdf_path = OUT / "12-技术长文.pdf"
subprocess.run([CHROME, "--headless=new", "--disable-gpu", "--no-pdf-header-footer",
                f"--print-to-pdf={pdf_path}", html_path.resolve().as_uri()],
               check=True, capture_output=True)
print("PDF", pdf_path.stat().st_size // 1024, "KB", "HTML", html_path.stat().st_size // 1024, "KB")
