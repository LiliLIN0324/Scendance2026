# -*- coding: utf-8 -*-
"""Render 9 xiaohongshu cards at 1080x1440."""
from pathlib import Path
import subprocess

SRC = Path(__file__).resolve().parent
ROOT = SRC.parent
OUT = ROOT / "deliverables" / "product-share-2026-12" / "05-小红书-9图"
OUT.mkdir(parents=True, exist_ok=True)
A = SRC / "assets"
CHROME = r"C:\Program Files\Google\Chrome\Application\chrome.exe"


def uri(p):
    return (A / p).resolve().as_uri()


def card(body, name, dark=False):
    html = f"""<!doctype html><html><head><meta charset="utf-8"><style>
*{{box-sizing:border-box;margin:0;padding:0}}
html,body{{width:1080px;height:1440px;overflow:hidden;background:#F7F5ED;color:#26392F;
 font-family:'Microsoft YaHei','PingFang SC',sans-serif;-webkit-font-smoothing:antialiased}}
.card{{position:relative;width:1080px;height:1440px;overflow:hidden;background:{'#1E2A20' if dark else '#F7F5ED'}}}
img{{display:block}}
.k{{font-size:24px;letter-spacing:.22em;color:#6F8F52;font-weight:700}}
.brand{{position:absolute;left:64px;top:56px;font-size:24px;letter-spacing:.2em;color:#fff;font-weight:700}}
.corner{{position:absolute;right:56px;bottom:40px;font-size:20px;letter-spacing:.08em;color:rgba(255,255,255,.72)}}
.corner.dark{{color:#8A9286}}
</style></head><body><div class="card">{body}</div></body></html>"""
    hp = OUT / f"{name}.html"
    hp.write_text(html, encoding="utf-8")
    png = OUT / f"{name}.png"
    subprocess.run([CHROME, "--headless=new", "--disable-gpu", "--hide-scrollbars",
                    "--force-device-scale-factor=1", "--window-size=1080,1440",
                    "--run-all-compositor-stages-before-draw", "--virtual-time-budget=4000",
                    f"--screenshot={png}", hp.resolve().as_uri()], check=True, capture_output=True)
    print("PNG", png.name, png.stat().st_size // 1024, "KB")


# 1 cover
card(f"""
<img src="{uri('scene07-3x4.jpg')}" style="position:absolute;left:0;top:0;width:1080px;height:1440px;object-fit:cover">
<div style="position:absolute;inset:0;background:linear-gradient(180deg,rgba(20,26,16,.05),rgba(20,26,16,.30) 45%,rgba(20,26,16,.92))"></div>
<div class="brand">幕景 SCENDANCE</div>
<div style="position:absolute;left:64px;top:820px;width:900px">
  <div style="font-size:28px;letter-spacing:.2em;color:#CFE0B8;font-weight:700">真实场地 · 可编辑 3D</div>
  <div style="font-size:112px;line-height:1.08;font-weight:700;color:#fff;letter-spacing:-.03em;margin-top:14px">效果图，<br>不算方案</div>
  <div style="font-size:40px;line-height:1.5;color:#E7EAD9;margin-top:22px">真实场地 → 能走进去的 3D<br>→ 能照着搭的清单</div>
</div>
<div class="corner">演示场景 · 示意</div>
""", "01-封面")

# 2 pain
card(f"""
<img src="{uri('scene07.jpg')}" style="position:absolute;left:0;top:0;width:1080px;height:760px;object-fit:cover">
<div style="position:absolute;left:0;top:0;width:1080px;height:760px;background:linear-gradient(180deg,rgba(20,26,16,.1),rgba(247,245,237,0))"></div>
<div style="position:absolute;left:64px;top:690px;width:950px">
  <div style="font-size:100px;line-height:1.1;font-weight:700;color:#26392F;letter-spacing:-.03em">好看，<br>但摆不下</div>
</div>
<div style="position:absolute;left:64px;top:1000px;width:950px">
  <div style="font-size:34px;line-height:1.6;color:#465C33;font-weight:600">图对不上现场，尺寸一错，物料白做。</div>
  <div style="font-size:30px;line-height:2;color:#5C6558;margin-top:26px">图里 8 桌，现场放 6 桌<br>拱门差 40 cm，现场锯短<br>改一版，返工三天</div>
</div>
<div class="corner dark">演示场景 · 示意</div>
""", "02-痛点")

# 3 real site
card(f"""
<div style="position:absolute;left:64px;top:64px">
  <div class="k">01 / 真场地</div>
  <div style="font-size:86px;line-height:1.16;font-weight:700;margin-top:16px;letter-spacing:-.02em">先把场地<br>量出来</div>
  <div style="font-size:34px;line-height:1.55;color:#5C6558;margin-top:18px">手机拍完重建，场地自动对齐<br>到 23.8 × 16.1 m。</div>
</div>
<div style="position:absolute;left:0;top:560px;width:1080px;height:880px;overflow:hidden">
  <img src="{uri('scene07.jpg')}" style="width:1080px;height:880px;object-fit:cover">
  <div style="position:absolute;left:80px;top:120px;right:80px;bottom:80px;border:2px solid rgba(255,255,255,.7)"></div>
  <div style="position:absolute;left:80px;top:120px;right:80px;height:2px;background:#fff"></div>
  <div style="position:absolute;left:80px;top:120px;width:2px;bottom:80px;background:#fff"></div>
  <div style="position:absolute;left:300px;top:84px;font-size:28px;color:#fff;font-weight:700">23.8 m</div>
  <div style="position:absolute;left:96px;top:420px;font-size:28px;color:#fff;font-weight:700">16.1 m</div>
</div>
<div style="position:absolute;left:64px;top:620px;display:flex;gap:16px">
  <div style="background:#26392F;color:#fff;border-radius:40px;padding:14px 24px;font-size:26px;font-weight:700">0.1 m 精度</div>
  <div style="background:#26392F;color:#fff;border-radius:40px;padding:14px 24px;font-size:26px;font-weight:700">自动进撤销</div>
</div>
<div class="corner">演示场景 · 示意</div>
""", "03-真场地")

# 4 zones
zones = [(250, 560, "01"), (300, 780, "02"), (560, 640, "03"), (760, 520, "04"),
         (780, 760, "05"), (560, 980, "06"), (760, 980, "07")]
dots = "".join(
    f"<div style='position:absolute;left:{x-30}px;top:{y-30}px;width:60px;height:60px;border-radius:50%;"
    f"background:#F7F5ED;color:#26392F;font-size:24px;font-weight:700;text-align:center;line-height:60px'>{n}</div>"
    for x, y, n in zones)
card(f"""
<img src="{uri('scene07.jpg')}" style="position:absolute;left:0;top:0;width:1080px;height:1440px;object-fit:cover">
<div style="position:absolute;inset:0;background:linear-gradient(180deg,rgba(20,26,16,.82),rgba(20,26,16,.12) 45%,rgba(20,26,16,.55))"></div>
<div style="position:absolute;left:64px;top:70px">
  <div style="font-size:24px;letter-spacing:.2em;color:#CFE0B8;font-weight:700">02 / 真方案</div>
  <div style="font-size:92px;line-height:1.14;font-weight:700;color:#fff;margin-top:16px;letter-spacing:-.02em">七个分区，<br>三条流线</div>
  <div style="font-size:32px;line-height:1.55;color:#E7EAD9;margin-top:16px">2D 和 3D 是同一份数据，<br>改一处，两边一起动。</div>
</div>
{dots}
<div style="position:absolute;left:64px;bottom:56px;background:rgba(20,26,16,.72);border-radius:10px;padding:16px 22px;font-size:24px;color:#E7EAD9">编号与流线为示意</div>
<div class="corner">演示场景 · 示意</div>
""", "04-真方案")

# 5 agent
card(f"""
<div style="position:absolute;left:0;top:0;width:1080px;height:260px;background:#F7F5ED"></div>
<div style="position:absolute;left:64px;top:60px">
  <div class="k">03 / AGENT</div>
  <div style="font-size:86px;line-height:1.12;font-weight:700;margin-top:12px;letter-spacing:-.02em">AI 提案，人点头</div>
</div>
<div style="position:absolute;left:0;top:260px;width:1080px;height:840px;overflow:hidden">
  <img src="{uri('ui-proposal.jpg')}" style="width:1080px;height:840px;object-fit:cover;object-position:left top">
  <div style="position:absolute;left:0;top:0;width:330px;height:840px;border:4px solid #6F8F52"></div>
  <div style="position:absolute;left:20px;top:20px;background:#6F8F52;color:#fff;font-size:24px;font-weight:700;padding:8px 14px">提案卡</div>
</div>
<div style="position:absolute;left:0;top:1100px;width:1080px;height:340px;background:#F7F5ED"></div>
<div style="position:absolute;left:64px;top:1130px">
  <div style="font-size:46px;font-weight:700;color:#26392F">Δx −2.000 m · 0 残差</div>
  <div style="font-size:32px;line-height:1.6;color:#5C6558;margin-top:10px">说「往西挪 2 米」，实测就是 2 米；<br>不确认，不落盘。</div>
</div>
<div class="corner dark">界面实拍 · 2026-11-19 · 示例场地</div>
""", "05-Agent")

# 6 delivery
card(f"""
<div style="position:absolute;left:64px;top:64px">
  <div class="k">04 / 交付</div>
  <div style="font-size:92px;line-height:1.1;font-weight:700;margin-top:14px;letter-spacing:-.03em">交付不是<br>一张图</div>
  <div style="font-size:32px;color:#5C6558;margin-top:16px">机位图册、物料清单、DXF 平面，<br>执行团队照着搭。</div>
</div>
<div style="position:absolute;left:64px;top:520px;width:952px;height:330px;background:#fff;border:1px solid #DDE3D2;border-radius:12px;padding:20px">
  <img src="{uri('scene07-3x4.jpg')}" style="width:300px;height:288px;object-fit:cover;border-radius:6px;float:left;margin-right:26px">
  <div style="font-size:34px;font-weight:700;margin-top:14px">机位图册</div>
  <div style="font-size:26px;line-height:1.6;color:#5C6558;margin-top:10px">4 机位 + 离线 HTML<br>客户在手机上翻</div>
  <div style="font-size:22px;color:#6F8F52;font-weight:700;margin-top:22px">PDF / HTML</div>
</div>
<div style="position:absolute;left:64px;top:880px;width:952px;height:250px;background:#fff;border:1px solid #DDE3D2;border-radius:12px;padding:22px">
  <div style="font-size:34px;font-weight:700">物料清单 CSV</div>
  <div style="font-size:26px;line-height:1.7;color:#5C6558;margin-top:8px">8 桌 · 12 件花艺 · 6 盏灯 · 1 个拱门<br>件数、品类、尺寸与画布一致</div>
</div>
<div style="position:absolute;left:64px;top:1160px;width:952px;height:190px;background:#fff;border:1px solid #DDE3D2;border-radius:12px;padding:22px">
  <div style="font-size:34px;font-weight:700">DXF 平面</div>
  <div style="font-size:26px;color:#5C6558;margin-top:8px">按比例 · 可进 CAD</div>
</div>
<div class="corner dark">交付物示意</div>
""", "06-交付")

# 7 boundary
card(f"""
<div style="position:absolute;left:64px;top:64px">
  <div class="k">05 / 边界</div>
  <div style="font-size:92px;line-height:1.1;font-weight:700;margin-top:14px;letter-spacing:-.03em">边界，<br>先讲清楚</div>
  <div style="font-size:32px;line-height:1.55;color:#5C6558;margin-top:18px">3DGS 只给观感，<br>不提供精确几何。</div>
</div>
<div style="position:absolute;left:64px;top:540px;font-size:360px;line-height:1;font-weight:700;color:#E7ECD7">49</div>
<div style="position:absolute;left:390px;top:700px;font-size:44px;color:#8A9286">/ 100</div>
<div style="position:absolute;left:64px;top:920px;width:952px">
  <div style="height:20px;background:#E3E7DA;border-radius:10px;position:relative">
    <div style="position:absolute;left:0;top:0;width:49%;height:20px;background:#6F8F52;border-radius:10px"></div>
    <div style="position:absolute;left:50%;top:-12px;width:4px;height:44px;background:#B85C4A"></div>
    <div style="position:absolute;left:52%;top:30px;font-size:22px;color:#B85C4A;font-weight:700">50 分重采线</div>
  </div>
</div>
<div style="position:absolute;left:64px;top:1030px;width:952px;font-size:28px;line-height:1.85;color:#4C554A">
  合格样本：180 张 / 3 层 / 330° = 100 分<br>
  西湖现有：24 张 / 102.6° = 49 分<br>
  不达标，我们会直接说做不了
</div>
<div class="corner dark">评分闸示意</div>
""", "07-边界")

# 8 tech
card(f"""
<div style="position:absolute;left:64px;top:64px">
  <div style="font-size:24px;letter-spacing:.2em;color:#CFE0B8;font-weight:700">06 / 技术栈</div>
  <div style="font-size:96px;line-height:1.1;font-weight:700;color:#fff;margin-top:14px;letter-spacing:-.03em">两张底牌</div>
  <div style="font-size:32px;line-height:1.55;color:#C9D4BC;margin-top:16px">Aholo 重建真实场地，<br>Lux3D 生成定制物料。</div>
</div>
<div style="position:absolute;left:64px;top:560px;width:952px;height:150px;background:#2B3A2B;border:1px solid #5F7355;border-radius:12px;padding:24px">
  <div style="font-size:40px;font-weight:700;color:#fff">Aholo Reality</div>
  <div style="font-size:26px;color:#B9C6AA;margin-top:6px">照片 / 视频 → 3DGS 场地</div>
</div>
<div style="position:absolute;left:64px;top:750px;width:952px;height:150px;background:#2B3A2B;border:1px solid #5F7355;border-radius:12px;padding:24px">
  <div style="font-size:40px;font-weight:700;color:#fff">Lux3D</div>
  <div style="font-size:26px;color:#B9C6AA;margin-top:6px">一句描述 → GLB 物料</div>
</div>
<div style="position:absolute;left:64px;top:940px;width:952px;height:150px;background:#6F8F52;border-radius:12px;padding:24px">
  <div style="font-size:40px;font-weight:700;color:#fff">幕景</div>
  <div style="font-size:26px;color:#EAF0DD;margin-top:6px">七分区方案 + 三件套交付</div>
</div>
<div style="position:absolute;left:64px;top:1150px;font-size:30px;color:#C9D4BC">529 个 GLB 物料，原位替换</div>
<div class="corner">技术栈示意</div>
""", "08-技术栈", dark=True)

# 9 CTA
card(f"""
<img src="{uri('scene07-3x4.jpg')}" style="position:absolute;left:0;top:0;width:1080px;height:1440px;object-fit:cover">
<div style="position:absolute;inset:0;background:linear-gradient(180deg,rgba(20,26,16,.25),rgba(20,26,16,.88))"></div>
<div style="position:absolute;left:64px;top:760px">
  <div style="font-size:96px;line-height:1.1;font-weight:700;color:#fff;letter-spacing:-.03em">扫码，<br>走进去看</div>
  <div style="font-size:32px;line-height:1.6;color:#E7EAD9;margin-top:18px">杭州备婚 / 活动策划<br>私信「场地」约 30 分钟试用</div>
</div>
<div style="position:absolute;right:64px;bottom:100px;width:300px;height:300px;background:#F7F5ED;border-radius:16px;padding:14px">
  <img src="{uri('qr.png')}" style="width:272px;height:272px">
</div>
<div class="corner" style="left:64px;right:auto">演示场景 · 示意</div>
""", "09-CTA")

print("done")
