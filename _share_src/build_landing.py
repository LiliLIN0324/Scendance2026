# -*- coding: utf-8 -*-
"""Build a single-file, offline product-share landing page."""
import base64
from pathlib import Path

SRC = Path(__file__).resolve().parent
OUT = SRC.parent / "deliverables" / "product-share-2026-12"


def b64(name):
    p = SRC / "assets" / name
    return "data:image/jpeg;base64," + base64.b64encode(p.read_bytes()).decode()


def b64png(name):
    p = SRC / "assets" / name
    return "data:image/png;base64," + base64.b64encode(p.read_bytes()).decode()


HERO = b64("scene07.jpg")
S2 = b64("scene02.jpg")
S9 = b64("scene09.jpg")
QR = b64png("qr.png")

html = f"""<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>幕景 Scendance · 让真实场地可以搭建</title>
<style>
:root{{--ink:#26392F;--deep:#465C33;--green:#6F8F52;--paper:#F7F5ED;--soft:#E7ECD7;--muted:#6A7268;--line:#CFD6C4}}
*{{box-sizing:border-box}} html{{scroll-behavior:smooth}}
body{{margin:0;background:var(--paper);color:var(--ink);font-family:'Microsoft YaHei','PingFang SC',sans-serif;line-height:1.7;-webkit-font-smoothing:antialiased}}
a{{color:inherit;text-decoration:none}} img{{max-width:100%;display:block}}
.wrap{{max-width:1180px;margin:0 auto;padding:0 28px}}
nav{{position:sticky;top:0;z-index:20;background:rgba(247,245,237,.88);backdrop-filter:blur(14px);border-bottom:1px solid var(--line)}}
nav .wrap{{display:flex;align-items:center;justify-content:space-between;height:64px}}
.brand{{font-weight:700;letter-spacing:.16em;font-size:14px}} .brand span{{color:var(--green)}}
nav .links{{display:flex;gap:26px;font-size:13px;color:var(--muted)}} nav .links a:hover{{color:var(--ink)}}
.hero{{position:relative;min-height:78vh;display:flex;align-items:flex-end;background:url('{HERO}') center/cover no-repeat;color:#fff;overflow:hidden}}
.hero:after{{content:'';position:absolute;inset:0;background:linear-gradient(180deg,rgba(20,26,16,.10),rgba(20,26,16,.82))}}
.hero .wrap{{position:relative;z-index:2;padding-top:110px;padding-bottom:84px}}
.kicker{{font-size:12px;letter-spacing:.22em;color:#CFE0B8;font-weight:700}}
h1{{font-size:clamp(44px,6.4vw,86px);line-height:1.08;letter-spacing:-.03em;margin:18px 0 0;font-weight:700}}
.lede{{font-size:clamp(16px,1.8vw,22px);color:#E7EAD9;max-width:640px;margin:22px 0 0}}
.btns{{display:flex;gap:12px;margin-top:30px;flex-wrap:wrap}}
.btn{{display:inline-block;padding:13px 22px;border-radius:999px;font-size:14px;font-weight:700;letter-spacing:.02em}}
.btn.p{{background:var(--green);color:#fff}} .btn.s{{border:1px solid rgba(255,255,255,.5);color:#fff}}
.note{{position:absolute;right:28px;bottom:18px;font-size:11px;color:rgba(255,255,255,.65);z-index:2}}
section{{padding:86px 0}} .sec-k{{font-size:11px;letter-spacing:.2em;color:var(--green);font-weight:700}}
h2{{font-size:clamp(30px,3.6vw,46px);line-height:1.2;letter-spacing:-.02em;margin:10px 0 0;font-weight:700}}
.sub{{color:var(--muted);font-size:16px;max-width:720px;margin:12px 0 0}}
.nums{{display:grid;grid-template-columns:repeat(3,1fr);gap:26px;margin-top:44px}}
.num{{border-top:3px solid var(--green);padding-top:14px}}
.num b{{font-size:clamp(30px,4vw,48px);line-height:1.1;display:block}} .num i{{font-style:normal;color:var(--green);font-size:16px;font-weight:700}}
.num p{{color:var(--muted);font-size:13px;margin:6px 0 0}}
.split{{display:grid;grid-template-columns:1.05fr .95fr;gap:48px;align-items:center;margin-top:40px}}
.split img{{border-radius:10px}}
.steps{{display:grid;grid-template-columns:repeat(5,1fr);gap:14px;margin-top:46px}}
.step{{border-top:2px solid var(--line);padding-top:14px}}
.step b{{display:block;font-size:13px;color:var(--green);letter-spacing:.1em}}
.step h3{{margin:8px 0 4px;font-size:17px}} .step p{{margin:0;color:var(--muted);font-size:12.5px;line-height:1.6}}
.cards{{display:grid;grid-template-columns:repeat(3,1fr);gap:18px;margin-top:30px}}
.card{{background:#fff;border:1px solid var(--line);border-radius:10px;overflow:hidden}}
.card img{{height:180px;object-fit:cover;width:100%}} .card div{{padding:16px 18px 18px}}
.card h3{{margin:0;font-size:17px}} .card p{{margin:4px 0 0;color:var(--muted);font-size:13px}}
.dark{{background:#26392F;color:#F4F6EC}} .dark .sub,.dark .num p,.dark .step p{{color:#B9C6AA}}
.dark .num{{border-top-color:#8FA97A}} .dark .num i{{color:#C9DCB1}} .dark .step{{border-top-color:#4A5A45}}
.quote{{font-family:'SimSun',serif;font-size:clamp(24px,3vw,34px);line-height:1.5;margin:0}}
.rows{{margin-top:32px;border-top:1px solid var(--line)}}
.row{{display:grid;grid-template-columns:150px 1fr;gap:20px;padding:16px 0;border-bottom:1px solid var(--line);font-size:14px}}
.row b{{color:var(--deep)}} .row span{{color:var(--muted)}}
.cta{{display:grid;grid-template-columns:1fr 260px;gap:48px;align-items:center}}
.qr{{background:#fff;border:1px solid var(--line);border-radius:12px;padding:14px}}
footer{{border-top:1px solid var(--line);padding:28px 0;color:var(--muted);font-size:12px}}
@media(max-width:820px){{
 nav .links{{display:none}} .nums{{grid-template-columns:1fr}} .split{{grid-template-columns:1fr}} .steps{{grid-template-columns:1fr 1fr}}
 .cards{{grid-template-columns:1fr}} .cta{{grid-template-columns:1fr}} .row{{grid-template-columns:1fr;gap:4px}}
 section{{padding:60px 0}}
}}
</style></head><body>
<nav><div class="wrap"><div class="brand">幕景 <span>SCENDANCE</span></div>
<div class="links"><a href="#numbers">实测</a><a href="#how">五步</a><a href="#deliver">交付</a><a href="#boundary">边界</a><a href="#try">试用</a></div></div></nav>

<header class="hero"><div class="wrap">
  <div class="kicker">AHOLO 全球 3D AI 黑客松 · 2026</div>
  <h1>让真实场地<br>可以搭建</h1>
  <p class="lede">生成模型给你一张好看的图；幕景给你一个量得准、摆得下、交得出的真实场地方案。</p>
  <div class="btns"><a class="btn p" href="#try">扫码看方案</a><a class="btn s" href="#how">看它怎么工作</a></div>
</div><div class="note">演示场景 · 示意</div></header>

<section id="numbers"><div class="wrap">
  <div class="sec-k">CHECKABLE NUMBERS</div>
  <h2>三个可以复核的数字</h2>
  <p class="sub">不靠形容词，靠实测。口径见 docs/04、AGENTS.md，谁来都可以复跑。</p>
  <div class="nums">
    <div class="num"><b>23.8 × 16.1<i> m</i></b><p>场地自动对齐到扫描实测；0.1 m 精度，进撤销历史。</p></div>
    <div class="num"><b>−2.000<i> m</i></b><p>「往西挪 2 米」实测位移，0 残差；人确认才落盘。</p></div>
    <div class="num"><b>751<i> 字符</i></b><p>只读分享链接，自包含快照；未登录可开，编辑控件 0。</p></div>
  </div>
</div></section>

<section id="how"><div class="wrap">
  <div class="sec-k">HOW IT WORKS</div>
  <h2>一条方案的五步</h2>
  <p class="sub">场地是坐标系，不是背景图；尺寸必须从场地长出来。</p>
  <div class="steps">
    <div class="step"><b>01</b><h3>选场地</h3><p>真实扫描或空白场地</p></div>
    <div class="step"><b>02</b><h3>圈范围</h3><p>锚点 + 边界成为坐标系</p></div>
    <div class="step"><b>03</b><h3>采集重建</h3><p>手机采集，Aholo 出 3DGS</p></div>
    <div class="step"><b>04</b><h3>摆方案</h3><p>七分区 / 三流线，Agent 协作</p></div>
    <div class="step"><b>05</b><h3>交付</h3><p>图册 / CSV / DXF / 链接</p></div>
  </div>
  <div class="split">
    <img src="{S2}" alt="方案示意">
    <div><div class="sec-k">REAL SITE</div><h2 style="font-size:30px;margin-top:8px">3DGS 做底，矢量壳做尺</h2>
      <p class="sub">手机照片/视频重建成 3DGS 场景；量尺与碰撞由矢量壳和 GLB 承担。953 万点场景三档 LOD，首屏先挂最粗档。</p></div>
  </div>
</div></section>

<section id="deliver" class="dark"><div class="wrap">
  <div class="sec-k" style="color:#C9DCB1">DELIVERABLES</div>
  <h2>交付不是一张截图</h2>
  <p class="sub">图册、清单、平面、只读链接，同一份方案导出来。</p>
  <div class="cards">
    <div class="card"><img src="{HERO}" alt="图册"><div><h3>机位图册</h3><p>4 机位 + 离线 HTML，客户在手机上翻。</p></div></div>
    <div class="card"><img src="{S9}" alt="清单"><div><h3>物料清单 CSV</h3><p>件数、品类、尺寸与画布一致。</p></div></div>
    <div class="card"><img src="{S2}" alt="平面"><div><h3>DXF 平面</h3><p>按比例，可进 CAD。</p></div></div>
  </div>
  <div class="rows" style="border-top-color:#4A5A45">
    <div class="row" style="border-bottom-color:#4A5A45"><b style="color:#C9DCB1">Agent</b><span>先提案、半透明预览，人确认才写画布；确认与驳回都留痕。</span></div>
    <div class="row" style="border-bottom-color:#4A5A45"><b style="color:#C9DCB1">2D / 3D</b><span>同一份数据，改一处两边一起动。</span></div>
  </div>
</div></section>

<section id="boundary"><div class="wrap">
  <div class="sec-k">BOUNDARIES</div>
  <h2>我们主动划的边界</h2>
  <p class="sub">边界不是免责，是交付前的验收条件。</p>
  <div class="split">
    <div><p class="quote">看起来对，<br>不等于量得准。</p>
      <p class="sub" style="margin-top:18px">量尺与碰撞由矢量壳和 GLB 承担；3DGS 负责好看，不负责尺寸。</p></div>
    <div>
      <div class="rows">
        <div class="row"><b>采集评分</b><span>180 张 / 3 层 / 330° = 100 分；低于 50 分建议重采。</span></div>
        <div class="row"><b>西湖素材</b><span>24 张 / 102.6° = 49 分，判定重采；不拿它冒充实景。</span></div>
        <div class="row"><b>分享页</b><span>目前是布局示意；真实环境修复中。</span></div>
        <div class="row"><b>缩放 / 数量</b><span>解析还有错，今天只演示移动。</span></div>
      </div>
    </div>
  </div>
</div></section>

<section id="try" class="dark"><div class="wrap"><div class="cta">
  <div><div class="sec-k" style="color:#C9DCB1">SCAN / TRY</div>
    <h2 style="color:#fff">扫码，走进去看</h2>
    <p class="sub">只读方案，未登录可开。想试自己的场地，采集 200 张起，先过评分闸，再谈方案。</p>
    <p class="sub" style="margin-top:10px">私信「场地」约 30 分钟试用 · 杭州备婚 / 活动策划</p>
    <p class="sub" style="margin-top:10px;color:#C9DCB1">https://scendance.lilicoding.space</p>
  </div>
  <div class="qr"><img src="{QR}" alt="二维码"></div>
</div></div></section>

<footer><div class="wrap" style="display:flex;justify-content:space-between;gap:20px;flex-wrap:wrap">
  <span>幕景 Scendance · 真实场景 3D 活动空间工作台 · 2026</span>
  <span>演示场景 · 示意｜事实口径：docs/04、README.md、AGENTS.md</span>
</div></footer>
</body></html>"""

(OUT / "09-分享落地页.html").write_text(html, encoding="utf-8")
print("HTML", (OUT / "09-分享落地页.html").stat().st_size // 1024, "KB")
