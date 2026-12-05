# -*- coding: utf-8 -*-
"""Print-ready HTML -> PDF pages (A5/A4) for the share kit."""
from pathlib import Path
import subprocess

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "deliverables" / "product-share-2026-12"
CHROME = r"C:\Program Files\Google\Chrome\Application\chrome.exe"
ASSETS = Path(__file__).resolve().parent / "assets"

CSS = """
*{box-sizing:border-box}
html,body{margin:0;padding:0;background:#fff;color:#26392F;
  font-family:'Microsoft YaHei','PingFang SC',sans-serif;-webkit-font-smoothing:antialiased;}
.page{position:relative;overflow:hidden;background:#FDFCF7;page-break-after:always;break-after:page;}
.page:last-child{page-break-after:auto;break-after:auto;}
.k{font-size:10px;letter-spacing:.18em;color:#6F8F52;font-weight:700;text-transform:uppercase}
h1{margin:0;font-weight:700;letter-spacing:-.02em}
h2{margin:0;font-weight:700}
p{margin:0}
.rule{height:1px;background:#CFD6C4}
.muted{color:#6A7268}
.green{color:#6F8F52}
.deep{color:#465C33}
table{border-collapse:collapse;width:100%}
td,th{vertical-align:top}
"""


def page(content, w, h, style=""):
    return f'<section class="page" style="width:{w}px;height:{h}px;{style}">{content}</section>'


def render(pages, out_pdf, w, h, html_name=None):
    doc = f"<!doctype html><html><head><meta charset='utf-8'><style>@page{{size:{w}px {h}px;margin:0}}{CSS}</style></head><body>{''.join(pages)}</body></html>"
    hp = OUT / (html_name or (out_pdf.stem + ".html"))
    hp.write_text(doc, encoding="utf-8")
    subprocess.run([CHROME, "--headless=new", "--disable-gpu", "--hide-scrollbars",
                    "--no-pdf-header-footer", "--run-all-compositor-stages-before-draw",
                    "--virtual-time-budget=5000", f"--print-to-pdf={out_pdf}",
                    hp.resolve().as_uri()], check=True, capture_output=True)
    print("PDF", out_pdf.name, out_pdf.stat().st_size // 1024, "KB")


# ---------- A5 口径卡 ----------
A5W, A5H = 559, 794
PAD = 26


def card_front():
    rows = [
        ("五步规格已定，单点已通，端到端在 staging 复测。", "「10 分钟全流程已跑通。」"),
        ("场地自动对齐到 23.8 × 16.1 m，0.1 m 精度。", "「尺寸可信，误差 ≤2%。」"),
        ("「往西挪 2 米」→ Δx −2.000 m，0 残差。", "「自然语言能精确缩放、加两盏。」"),
        ("干净场景只读链接 751 字符，未登录可开。", "「分享页带真实 3DGS 环境。」"),
        ("导出图册、CSV、DXF 平面。", "「能出全套施工图。」"),
        ("采集评分闸：180 张 / 3 层 / 330° = 100 分。", "「什么照片都能重建。」"),
        ("西湖园林是演示场景，不指认具体园子。", "「西湖实景案例。」"),
    ]
    tr = "".join(
        f"<tr><td style='padding:6.5px 6px;border-bottom:1px solid #E3E7DA;font-size:11px;line-height:1.5'>{a}</td>"
        f"<td style='padding:6.5px 6px;border-bottom:1px solid #E3E7DA;font-size:11px;line-height:1.5;color:#8A4A3E'>{b}</td></tr>"
        for a, b in rows)
    return page(f"""
<div style="position:absolute;left:0;top:0;width:100%;height:6px;background:#6F8F52"></div>
<div style="padding:{PAD}px {PAD}px 0">
  <div class="k">SCENDANCE · 对外口径卡 · 正面</div>
  <h1 style="font-size:25px;margin-top:8px;line-height:1.2">幕景 · 对外口径卡</h1>
  <p style="margin-top:8px;font-size:11.2px;line-height:1.6;color:#465C33">
    生成模型给你一张好看的图；幕景给你一个量得准、摆得下、交得出的真实场地方案。</p>
  <div style="margin-top:12px;display:flex;gap:8px">
    <div style="flex:1;background:#EDF1E3;border-radius:5px;padding:7px 8px">
      <div style="font-size:10px;font-weight:700;color:#465C33;letter-spacing:.1em">能说 · 有依据</div>
    </div>
    <div style="flex:1;background:#F6E9E4;border-radius:5px;padding:7px 8px">
      <div style="font-size:10px;font-weight:700;color:#8A4A3E;letter-spacing:.1em">不能说 · 未验收</div>
    </div>
  </div>
  <table style="margin-top:2px"><tr>
    <td style="width:50%;padding:0 6px 0 0;vertical-align:top">
      {''.join(f"<div style='font-size:11px;line-height:1.5;padding:6.5px 0;border-bottom:1px solid #E3E7DA'>{a}</div>" for a,b in rows)}
    </td>
    <td style="width:50%;padding:0 0 0 6px;vertical-align:top">
      {''.join(f"<div style='font-size:11px;line-height:1.5;padding:6.5px 0;border-bottom:1px solid #E3E7DA;color:#8A4A3E'>{b}</div>" for a,b in rows)}
    </td>
  </tr></table>
  <div style="margin-top:10px;background:#26392F;color:#F4F6EC;border-radius:5px;padding:9px 11px">
    <div style="font-size:9.5px;letter-spacing:.12em;color:#C9DCB1;font-weight:700">三条现场纪律</div>
    <div style="font-size:10.2px;line-height:1.6;margin-top:4px">① 不现场点「生成物料」：3–5 分钟，且扣额度。<br>
    ② 不演示缩放、不演示「加两盏」：当前会算错。<br>
    ③ 分享只开干净场景或 6 件场景：含本机库件会丢件。</div>
  </div>
  <div style="margin-top:11px;border-left:3px solid #6F8F52;padding-left:11px">
    <div style="font-size:12px;line-height:1.7;color:#26392F;font-weight:600">你上次看到的效果图，<br>现场搭出来差多少？</div>
    <div style="font-size:9.5px;line-height:1.6;color:#6A7268;margin-top:4px">幕景先量场地，再摆方案；不是先画图，再猜场地。</div>
  </div>
  <div style="margin-top:9px;font-size:9.2px;color:#465C33;letter-spacing:.04em">适用：婚礼 · 企业活动 · 场地招商</div>
  <div style="position:absolute;left:{PAD}px;right:{PAD}px;bottom:14px;font-size:8.5px;color:#8A9286;display:flex;justify-content:space-between">
    <span>数字口径：docs/04、README、AGENTS.md</span><span>正面 · 01</span>
  </div>
</div>""", A5W, A5H)


def card_back():
    qa = [
        ("这是什么？", "真实场地 → 可编辑 3D → 可执行方案。"),
        ("和酷家乐不同？", "不比友商；起点是扫描，终点是清单与平面。"),
        ("能重建我家场地？", "可以，按 200 张 / 3 层 / 330° 标准拍。"),
        ("多少钱？", "现场不报价；以站内定价页为准。"),
        ("多久？", "纯操作 60–90 秒；生成 4–6 分钟；重建另计。"),
        ("尺寸准不准？", "自动对齐 23.8 × 16.1 m；误差验收在做。"),
        ("分享为什么少件？", "已知 G2，含本机库件会丢；正在修。"),
        ("AI 会不会乱改？", "先提案，人确认才写；可撤回、留痕。"),
        ("数据存哪？", "本机默认；云端项目存 Supabase。"),
        ("能出施工图？", "图册 / CSV / DXF；不是全套施工图。"),
        ("西湖是实景？", "不是，演示场景；现有素材 49 分已判重采。"),
        ("生成多久？", "Lux3D 口径 3–5 分钟，未公开实测。"),
        ("失败怎么办？", "保留原因可重试；红线是不重复扣额度。"),
        ("支持室内？", "主线户外；室内扫描能进，但未按室内校准。"),
        ("团队几人？", "小团队；不对外报人数。"),
        ("怎么商业化？", "今天只讲邀请试用，不讲收入。"),
        ("和 Aholo/Lux3D？", "Aholo 重建，Lux3D 生成，幕景做画布与交付。"),
        ("能本地部署？", "可以；需自配 Supabase 与供应商密钥。"),
        ("隐私？", "照片与点云默认本机；上传前明确提示。"),
        ("下一步？", "先 G2，再 G5；随后 G4、G6。"),
    ]
    rows = "".join(
        f"<tr><td style='width:18px;padding:4px 0;color:#9AA391;font-size:8.6px'>{i+1:02d}</td>"
        f"<td style='width:118px;padding:4px 5px 4px 0;font-size:9.2px;font-weight:700;line-height:1.35'>{q}</td>"
        f"<td style='padding:4px 0;font-size:9.2px;line-height:1.45;color:#4C554A'>{a}</td></tr>"
        for i, (q, a) in enumerate(qa))
    return page(f"""
<div style="padding:{PAD}px {PAD}px 0">
  <div class="k">SCENDANCE · 对外口径卡 · 背面</div>
  <h1 style="font-size:22px;margin-top:6px">20 问一句话答案</h1>
  <p style="font-size:8.8px;color:#8A9286;margin-top:3px">第 4、15、16 问不展开；把时间留给第 6、7、8 问。</p>
  <table style="margin-top:6px">{rows}</table>
  <div style="margin-top:8px;border-top:1px solid #CFD6C4;padding-top:6px;font-size:8.6px;color:#6A7268;line-height:1.55">
    三句边界：3DGS 只给观感；分享页还没有真实背景；缩放和数量还在修。<br>
    一句收尾：AI 把重复劳动接过去，人保留决定权。
  </div>
  <div style="position:absolute;left:{PAD}px;right:{PAD}px;bottom:14px;font-size:8.5px;color:#8A9286;display:flex;justify-content:space-between">
    <span>证据：docs/04 · docs/01 · README.md</span><span>背面 · 02</span>
  </div>
</div>""", A5W, A5H)


# ---------- A4 一页纸 ----------
A4W, A4H = 794, 1123


def onepager_front():
    img = (ASSETS / "scene07.jpg").resolve().as_uri()
    return page(f"""
<div style="height:370px;background:url('{img}') center/cover no-repeat;position:relative">
  <div style="position:absolute;inset:0;background:linear-gradient(180deg,rgba(20,26,16,.15),rgba(20,26,16,.78))"></div>
  <div style="position:absolute;left:44px;top:38px;color:#fff;font-size:11px;letter-spacing:.18em;font-weight:700">幕景 SCENDANCE</div>
  <div style="position:absolute;left:44px;bottom:34px;color:#fff">
    <div style="font-size:40px;font-weight:700;line-height:1.12;letter-spacing:-.02em">让真实场地<br>可以搭建</div>
    <div style="font-size:13px;color:#E7EAD9;margin-top:10px">真实场景 3D 活动空间工作台 · Aholo 全球 3D AI 黑客松 2026</div>
  </div>
</div>
<div style="padding:28px 44px 0">
  <div style="font-size:15px;line-height:1.7;color:#465C33;font-weight:600">
    生成模型给你一张好看的图；幕景给你一个量得准、摆得下、交得出的真实场地方案。</div>
  <div style="display:flex;gap:18px;margin-top:22px">
    <div style="flex:1;border-top:3px solid #6F8F52;padding-top:9px">
      <div style="font-size:30px;font-weight:700">23.8 × 16.1<span style="font-size:13px;color:#6F8F52"> m</span></div>
      <div style="font-size:11px;color:#6A7268;margin-top:4px;line-height:1.5">场地自动对齐到扫描实测<br>0.1 m 精度，进撤销历史</div>
    </div>
    <div style="flex:1;border-top:3px solid #6F8F52;padding-top:9px">
      <div style="font-size:30px;font-weight:700">−2.000<span style="font-size:13px;color:#6F8F52"> m</span></div>
      <div style="font-size:11px;color:#6A7268;margin-top:4px;line-height:1.5">「往西挪 2 米」实测位移<br>0 残差，确认才落盘</div>
    </div>
    <div style="flex:1;border-top:3px solid #6F8F52;padding-top:9px">
      <div style="font-size:30px;font-weight:700">751<span style="font-size:13px;color:#6F8F52"> 字符</span></div>
      <div style="font-size:11px;color:#6A7268;margin-top:4px;line-height:1.5">只读分享链接，自包含快照<br>未登录可开，编辑控件 0</div>
    </div>
  </div>
  <div style="margin-top:24px;display:flex;gap:20px">
    <div style="flex:1.15">
      <div style="font-size:10px;letter-spacing:.14em;color:#6F8F52;font-weight:700">三个断点</div>
      <div style="font-size:12px;line-height:1.75;color:#4C554A;margin-top:6px">
        量不准：尺寸靠猜，现场对不上。<br>
        摆不下：分区与流线没有同一坐标系。<br>
        交不出：图、清单、平面各说各话。</div>
    </div>
    <div style="flex:.85;background:#EDF1E3;border-radius:6px;padding:12px 14px">
      <div style="font-size:10px;letter-spacing:.14em;color:#465C33;font-weight:700">交付三件套</div>
      <div style="font-size:12px;line-height:1.8;color:#3E4A3D;margin-top:4px">机位图册 · 物料清单 CSV<br>DXF 平面 · 只读分享链接</div>
    </div>
  </div>
  <div style="margin-top:24px;display:flex;gap:12px">
    <div style="flex:1"><img src="{(ASSETS/'scene07-3x4.jpg').resolve().as_uri()}" style="width:100%;height:150px;object-fit:cover;border-radius:4px"><div style="font-size:10px;font-weight:700;margin-top:5px">婚礼</div><div style="font-size:9px;color:#6A7268">七分区 · 宾客流线</div></div>
    <div style="flex:1"><img src="{(ASSETS/'scene02-3x4.jpg').resolve().as_uri()}" style="width:100%;height:150px;object-fit:cover;border-radius:4px"><div style="font-size:10px;font-weight:700;margin-top:5px">企业活动</div><div style="font-size:9px;color:#6A7268">签到 · 主会场 · 疏散</div></div>
    <div style="flex:1"><img src="{(ASSETS/'scene09-3x4.jpg').resolve().as_uri()}" style="width:100%;height:150px;object-fit:cover;border-radius:4px"><div style="font-size:10px;font-weight:700;margin-top:5px">场地招商</div><div style="font-size:9px;color:#6A7268">空场 · 可售方案</div></div>
  </div>
  <div style="margin-top:22px;background:#26392F;color:#F4F6EC;border-radius:7px;padding:14px 18px;display:flex;align-items:center;justify-content:space-between">
    <div style="font-size:12px;line-height:1.65">不是 AI 替你做设计，<br>是 AI 把重复劳动接过去，人保留决定权。</div>
    <div style="font-size:9px;color:#C9DCB1;letter-spacing:.12em">SCENDANCE · 2026</div>
  </div>
  <div style="position:absolute;left:44px;right:44px;bottom:22px;display:flex;justify-content:space-between;align-items:end">
    <div style="font-size:9px;color:#8A9286">来源：docs/04 · README.md · AGENTS.md｜演示场景 · 示意</div>
    <div style="font-size:9px;color:#8A9286">正面 · 01 / 02</div>
  </div>
</div>""", A4W, A4H)


def onepager_back():
    steps = [("01", "选场地", "真实扫描或空白场地"), ("02", "圈范围", "锚点 + 边界即坐标系"),
             ("03", "采集重建", "手机采集，Aholo 出 3DGS"), ("04", "摆方案", "七分区 / 三流线"),
             ("05", "交付", "图册 / CSV / DXF / 链接")]
    flow = "".join(
        f"<div style='flex:1;text-align:center;position:relative'>"
        f"<div style='width:34px;height:34px;border:2px solid #6F8F52;border-radius:50%;margin:0 auto;font-size:11px;"
        f"line-height:30px;color:#6F8F52;font-weight:700'>{n}</div>"
        f"<div style='font-size:13px;font-weight:700;margin-top:8px'>{t}</div>"
        f"<div style='font-size:9.5px;color:#6A7268;margin-top:4px;line-height:1.45'>{d}</div></div>"
        for n, t, d in steps)
    return page(f"""
<div style="padding:40px 44px 0">
  <div style="font-size:10px;letter-spacing:.18em;color:#6F8F52;font-weight:700">HOW IT WORKS</div>
  <div style="font-size:32px;font-weight:700;margin-top:8px">一条方案的五步</div>
  <div style="font-size:12px;color:#6A7268;margin-top:6px">场地是坐标系，不是背景图；尺寸必须从场地长出来。</div>
  <div style="display:flex;gap:8px;margin-top:26px">{flow}</div>

  <div style="margin-top:34px;display:flex;gap:22px">
    <div style="flex:1">
      <div style="font-size:10px;letter-spacing:.14em;color:#6F8F52;font-weight:700">真场地</div>
      <div style="font-size:16px;font-weight:700;margin-top:6px">3DGS 做底，矢量壳做尺</div>
      <div style="font-size:11.5px;line-height:1.75;color:#4C554A;margin-top:6px">
        手机照片/视频重建成 3DGS 场景；量尺与碰撞由矢量壳和 GLB 承担。953 万点场景三档 LOD，首屏先挂最粗档。</div>
    </div>
    <div style="flex:1">
      <div style="font-size:10px;letter-spacing:.14em;color:#6F8F52;font-weight:700">真方案</div>
      <div style="font-size:16px;font-weight:700;margin-top:6px">先提案，人确认，才落盘</div>
      <div style="font-size:11.5px;line-height:1.75;color:#4C554A;margin-top:6px">
        七分区、三流线，2D/3D 同一份数据。Agent 改的是候选，不是画布；确认、驳回、作废都进复核台账。</div>
    </div>
  </div>

  <div style="margin-top:30px;background:#26392F;color:#F4F6EC;border-radius:8px;padding:20px 22px">
    <div style="font-size:10px;letter-spacing:.16em;color:#C9DCB1;font-weight:700">我们主动划的边界</div>
    <div style="font-size:15px;line-height:1.65;margin-top:8px;font-family:'SimSun',serif">看起来对，不等于量得准。</div>
    <div style="font-size:11px;line-height:1.75;color:#D6DCC8;margin-top:8px">
      3DGS 只给观感，不给精确几何；采集不到 50 分就重建不出来（西湖 24 张 / 102.6° = 49 分，判定重采）。<br>
      分享页目前是布局示意，真实环境在修；缩放与数量解析在下一步。</div>
  </div>

  <div style="margin-top:26px;display:flex;align-items:center;gap:24px">
    <img src="{(ASSETS/'qr.png').resolve().as_uri()}" style="width:118px;height:118px">
    <div style="flex:1">
      <div style="font-size:16px;font-weight:700">扫码看一个只读方案</div>
      <div style="font-size:11.5px;color:#4C554A;line-height:1.7;margin-top:5px">
        未登录可开；想试自己的场地，采集 200 张起，先过评分闸，再谈方案。<br>
        https://scendance.lilicoding.space</div>
    </div>
    <div style="font-size:9px;color:#8A9286;text-align:right">背面 · 02 / 02<br>演示场景 · 示意</div>
  </div>
  <div style="position:absolute;left:44px;right:44px;bottom:20px;font-size:9px;color:#8A9286">
    幕景 Scendance · 真实场景 3D 活动空间工作台 · 2026</div>
</div>""", A4W, A4H)


# ---------- run of show ----------
def ros_page1():
    rows = [
        ("0:00–0:40", "封面：夜景园林方案全图 + 主张", "「这是一张效果图。它很好看，但它不能告诉你桌子摆不摆得下、电从哪走、执行团队明天怎么搭。幕景做的是后一件事：把真实场地变成能搭建的 3D 空间。」", "停 2 秒再往下。"),
        ("0:40–2:00", "空间面板 → 真实场地列表 → 点选，画布出现", "「先选场地。这些不是效果图，是手机拍完重建出来的场地。点一下，它进画布，宽深自动对齐到实测的 23.8 乘 16.1 米。注意，是实测，不是我手输的。」", "缩略图占位：不要停在列表；接口慢就切预录。"),
        ("2:00–4:30", "Agent 输入「把共创桌往西挪 2 米」→ 提案卡 → 确认", "「现在让 Agent 改方案。我说，把共创桌往西挪两米。它先给提案——半透明是候选，线框是原位。我点确认，它才动。位移是 2.000 米，0 残差。AI 不替我做决定，它把重复劳动接过去。」", "模型没响应：播 20 秒预录，再回提案卡。"),
        ("4:30–6:00", "3D 视图旋转，分区高亮依次亮起", "「这是同一份方案的 3D。七个分区、三条流线：迎宾、仪式、用餐、合影、茶歇、备场、撤场。2D 和 3D 不是两张图，是同一份数据。」", "旋转卡顿：改点分区列表，逐个高亮。"),
        ("6:00–7:30", "导出面板 → 已生成好的图册、CSV、DXF", "「最后是交付。执行团队拿到的不是截图：机位图册，四个机位加一个离线 HTML；物料清单 CSV；DXF 平面，可以直接进 CAD。这三件是同一份方案导出来的，数字对得上。」", "不现场导出；提前生成，现场只打开。"),
        ("7:30–8:40", "分享菜单 → 只读链接 → 左手手机扫码打开", "「客户这边，一条只读链接。不用登录，没有编辑控件，手机上直接看。这个链接自带快照，751 个字符，发给谁都能开。」", "链接提前生成；网络差就展示缓存页。"),
        ("8:40–9:30", "边界页：3DGS 只给观感；采集 49 分", "「我们也说自己做不到的。3DGS 只提供观感，不提供精确几何；量尺和碰撞靠矢量壳和 GLB。采集不达标就重建不出来——西湖这套 24 张、102.6 度，只有 49 分，我们判定重采，不拿它冒充实景。」", "慢讲，不要赶。停 2 秒。"),
        ("9:30–10:00", "结尾：二维码 + 联系方式", "「扫码看这个方案。想试自己的场地，留个联系方式，我们按采集清单跟你对一遍。」", "二维码扫不出：报短链或让观众拍屏幕。"),
    ]
    tr = "".join(
        f"<tr><td style='height:104px;padding:10px 6px;border-bottom:1px solid #DDE3D2;font-size:11.8px;font-weight:700;color:#465C33;white-space:nowrap;vertical-align:middle'>{t}</td>"
        f"<td style='height:104px;padding:10px 6px;border-bottom:1px solid #DDE3D2;font-size:11.3px;line-height:1.55;vertical-align:middle'>{v}</td>"
        f"<td style='height:104px;padding:10px 6px;border-bottom:1px solid #DDE3D2;font-size:11.5px;line-height:1.6;vertical-align:middle'>{s}</td>"
        f"<td style='height:104px;padding:10px 6px;border-bottom:1px solid #DDE3D2;font-size:10.2px;line-height:1.55;color:#6A7268;vertical-align:middle'>{f}</td></tr>"
        for t, v, s, f in rows)
    return page(f"""
<div style="padding:36px 40px 0">
  <div style="font-size:10px;letter-spacing:.18em;color:#6F8F52;font-weight:700">RUN OF SHOW · 10:00</div>
  <div style="font-size:30px;font-weight:700;margin-top:6px">10 分钟现场执行表</div>
  <div style="font-size:11px;color:#6A7268;margin-top:5px">站位：屏幕左侧，右手控鼠标；手机在左手，7:30 起用。总时长 10:00，允许 ±30 秒。</div>
  <table style="margin-top:16px">
    <tr style="background:#EDF1E3">
      <th style="text-align:left;padding:7px 6px;font-size:9px;letter-spacing:.08em;width:68px">时间</th>
      <th style="text-align:left;padding:7px 6px;font-size:9px;letter-spacing:.08em;width:150px">画面</th>
      <th style="text-align:left;padding:7px 6px;font-size:9px;letter-spacing:.08em">台词（可直接念）</th>
      <th style="text-align:left;padding:7px 6px;font-size:9px;letter-spacing:.08em;width:120px">兜底</th>
    </tr>
    {tr}
  </table>
  <div style="margin-top:14px;background:#EDF1E3;border-radius:6px;padding:10px 14px;font-size:10.5px;line-height:1.65;color:#3E4A3D">
     <b style="color:#465C33">超时预案</b>　2:00 没进空间面板：跳过场地列表，直接点第一个；6:00 没导出：打开预生成文件夹，改讲「交付长什么样」；8:40 还没到边界：把边界压成一句，直接进结尾。
  </div>
  <div style="position:absolute;left:40px;right:40px;bottom:18px;font-size:8.5px;color:#8A9286;display:flex;justify-content:space-between">
    <span>数字口径：docs/04 · README.md</span><span>第 1 / 2 页</span></div>
</div>""", A4W, A4H)


def ros_page2():
    return page(f"""
<div style="padding:40px 44px 0">
  <div style="font-size:10px;letter-spacing:.18em;color:#6F8F52;font-weight:700">RUN OF SHOW · NOTES</div>
  <div style="font-size:28px;font-weight:700;margin-top:6px">三处必须停，三件不要做</div>
  <div style="display:flex;gap:24px;margin-top:22px">
    <div style="flex:1;background:#EDF1E3;border-radius:8px;padding:22px 22px">
      <div style="font-size:12px;font-weight:700;color:#465C33;letter-spacing:.1em">三处必须停</div>
      <div style="font-size:13.5px;line-height:2;color:#3E4A3D;margin-top:10px">
        0:40 主张说完，停 2 秒。<br>
        4:30 提案确认后，停 1 秒。<br>
        8:40 边界第一句后，停 2 秒。</div>
    </div>
    <div style="flex:1;background:#F6E9E4;border-radius:8px;padding:22px 22px">
      <div style="font-size:12px;font-weight:700;color:#8A4A3E;letter-spacing:.1em">三件不要做</div>
      <div style="font-size:13.5px;line-height:2;color:#6B4038;margin-top:10px">
        不点「生成物料」：3–5 分钟且扣额度。<br>
        不演示缩放 / 加两盏：当前会算错。<br>
        不说「10 分钟全流程」「西湖实景」。</div>
    </div>
  </div>

  <div style="margin-top:34px">
    <div style="font-size:10px;letter-spacing:.14em;color:#6F8F52;font-weight:700">讲者速记</div>
    <div style="font-size:17px;line-height:2;margin-top:8px">
      <b>开场</b>：效果图好看，但不能施工；幕景把真实场地变成能搭建的 3D。<br>
      <b>三个数字</b>：23.8 × 16.1 米；2.000 米 0 残差；751 字符。<br>
      <b>三个动作</b>：选场地 → 改一笔 → 导出 / 分享。<br>
      <b>三句边界</b>：3DGS 只给观感；分享页还没有真实背景；缩放和数量还在修。<br>
      <b>一句收尾</b>：AI 把重复劳动接过去，人保留决定权。
    </div>
  </div>

  <div style="margin-top:32px;border-top:1px solid #CFD6C4;padding-top:16px">
    <div style="font-size:10px;letter-spacing:.14em;color:#6F8F52;font-weight:700">现场检查（上场前 5 分钟）</div>
    <div style="font-size:13px;line-height:2;color:#4C554A;margin-top:6px">
      □ 两个未登录手机能开同一链接　□ 图册 / CSV / DXF 在同一文件夹<br>
      □ 90 秒片本地可播、音量试过　□ 二维码可扫、落地页首屏能开<br>
      □ 演示场景角标齐全　□ 分享件数与画布一致（干净场景 / 6 件场景各一次）
    </div>
  </div>
  <div style="margin-top:24px;background:#26392F;color:#F4F6EC;border-radius:8px;padding:16px 20px;display:flex;gap:26px">
    <div style="flex:1"><div style="font-size:9px;letter-spacing:.14em;color:#C9DCB1;font-weight:700">10:00 之后</div>
      <div style="font-size:12px;line-height:1.8;margin-top:5px">留联系方式；发采集清单；24 小时内发只读链接。</div></div>
    <div style="flex:1"><div style="font-size:9px;letter-spacing:.14em;color:#C9DCB1;font-weight:700">被问住时</div>
      <div style="font-size:12px;line-height:1.8;margin-top:5px">「这个还没验收，我记下来，回去给你准数。」</div></div>
  </div>
  <div style="margin-top:22px">
    <div style="font-size:10px;letter-spacing:.14em;color:#6F8F52;font-weight:700">现场备注（手写）</div>
    <div style="margin-top:8px">
      <div style="height:38px;border-bottom:1px solid #E3E7DA"></div>
      <div style="height:38px;border-bottom:1px solid #E3E7DA"></div>
      <div style="height:38px;border-bottom:1px solid #E3E7DA"></div>
      <div style="height:38px;border-bottom:1px solid #E3E7DA"></div>
      <div style="height:38px;border-bottom:1px solid #E3E7DA"></div>
    </div>
  </div>
  <div style="position:absolute;left:44px;right:44px;bottom:18px;font-size:8.5px;color:#8A9286;display:flex;justify-content:space-between">
    <span>幕景 Scendance · 产品分享包</span><span>第 2 / 2 页</span></div>
</div>""", A4W, A4H)


# ---------- FAQ ----------
FAQ = [
    ("这是什么？", "把真实户外场地变成能搭建的 3D 空间，再用 Agent 把方案摆进去。它不替代设计师，替代的是量尺、摆位、出清单这些重复劳动。"),
    ("和酷家乐有什么不同？", "不比较友商。差异在起点和终点：幕景从真实场地扫描出发，终点是能照着搭的清单与平面。室内硬装、全屋定制不在当前范围。"),
    ("能重建我家场地吗？", "可以，但要按采集标准拍：≥200 张、3 层环绕 + 俯视、相邻重叠 70–80%、2–3 个尺度基准。不达标会被评分闸拦下。"),
    ("多少钱？", "分享场合不口头报价；产品内有按次与订阅两档定价页，以站内为准。今天不承诺折扣或免费额度。"),
    ("多久？", "纯操作 60–90 秒；含一次生成 4–6 分钟；重建另计。10 分钟口径只在「已有扫描 + 生成装置」这条路成立。"),
    ("尺寸准不准？", "场地宽深自动对齐到 23.8 × 16.1 米，0.1 米精度，进撤销历史。米制标定入口还没暴露，误差 ≤2% 没验收；今天只说「自动对齐」。"),
    ("分享为什么少件？", "已知 G2：含本机库件的方案，分享快照会静默丢件——6 件显示 5 件，7 件报链接不完整。干净场景和仅 Agent 灯的场景正常；正在修。"),
    ("AI 会不会乱改？", "所有改动先出提案，半透明预览，人点确认才写画布；确认、驳回、作废都进复核台账，可撤回。缩放和数量解析还有错，今天只演示移动。"),
    ("数据存哪？", "本机扫描与生成物默认只登记在当前浏览器；云端项目存 Supabase。未上云的本地资产会阻止云端保存，这是有意的保护。"),
    ("能导出施工图吗？", "导出机位图册、物料清单 CSV、DXF 平面。不是全套施工图；尺寸精度以标定验收为准。"),
    ("西湖是不是实景？", "不是。西湖园林是 Demo 展示名，不指认任何具体园子或酒店。现有素材 24 张、覆盖 102.6 度、49 分，判定重采。"),
    ("生成要多久？", "Lux3D 文档口径 3–5 分钟；我们还没做真实提交的公开实测。现场不点生成，就是不拿观众耐心做测试。"),
    ("失败怎么办？", "任务卡保留失败原因、可重试；验收红线是失败不重复扣额度。生成不可用时明确提示，并给「从 529 件库里选」。"),
    ("支持室内吗？", "主线是户外；室内扫描能进画布，但当前采集指引与 Demo 都按户外校准。室内不作为本次分享的承诺场景。"),
    ("团队几个人？", "小团队，产品、前端、后端、设计一起做。不对外报人数，也不拿「大厂团队」做背书。"),
    ("怎么商业化？", "今天只讲邀请试用，不讲收入与套餐。正式定价与合同条款以产品发布为准，现场不报价。"),
    ("和 Aholo、Lux3D 什么关系？", "Aholo 负责照片/视频→3DGS 场地，Lux3D 负责对话生成 GLB 物料，幕景负责画布、Agent 与交付。重建质量取决于采集。"),
    ("能本地部署吗？", "可以自部署：仓库有 25 个迁移与 3 个 Edge Function。当前演示环境在云端；本地需自配 Supabase、Lux3D、高德与 Carto 密钥。"),
    ("隐私怎么保证？", "场地照片与点云默认留在本机；要跨设备分享必须先上传，上传前会明确提示，不会静默传走。"),
    ("下一步做什么？", "先修 G2 分享丢件，再补 G5 分享页真实背景与物料表；随后 G4 标定入口、G6 缩放与数量。这些是排期，不是已完成。"),
]


def faq_pages():
    pages = []
    for p in range(2):
        chunk = FAQ[p * 10:(p + 1) * 10]
        items = "".join(
            f"<div style='break-inside:avoid;min-height:150px;margin-bottom:0;padding-bottom:8px'>"
            f"<div style='font-size:13.2px;font-weight:700;color:#26392F'>{i+1+p*10:02d} · {q}</div>"
            f"<div style='font-size:12.2px;line-height:1.8;color:#4C554A;margin-top:4px'>{a}</div></div>"
            for i, (q, a) in enumerate(chunk))
        pages.append(page(f"""
<div style="padding:38px 44px 0">
  <div style="font-size:10px;letter-spacing:.18em;color:#6F8F52;font-weight:700">FAQ · 20 QUESTIONS</div>
  <div style="font-size:28px;font-weight:700;margin-top:6px">对外答疑 20 问</div>
  <div style="font-size:10.5px;color:#6A7268;margin-top:4px">每问一句话答案 + 一句边界；第 4、15、16 问不展开。</div>
  <div style="columns:2;column-gap:28px;margin-top:16px">{items}</div>
  <div style="position:absolute;left:44px;right:44px;bottom:150px;display:flex;gap:14px">
    <div style="flex:1;border-top:2px solid #6F8F52;padding-top:8px"><div style="font-size:10px;font-weight:700;color:#465C33">先答结论</div><div style="font-size:11px;line-height:1.6;color:#4C554A;margin-top:3px">一句话说清「是什么 / 不是什么」。</div></div>
    <div style="flex:1;border-top:2px solid #6F8F52;padding-top:8px"><div style="font-size:10px;font-weight:700;color:#465C33">再给边界</div><div style="font-size:11px;line-height:1.6;color:#4C554A;margin-top:3px">没验收的，不包装成已交付。</div></div>
    <div style="flex:1;border-top:2px solid #6F8F52;padding-top:8px"><div style="font-size:10px;font-weight:700;color:#465C33">不知道就说</div><div style="font-size:11px;line-height:1.6;color:#4C554A;margin-top:3px">记下来，回去给准数。</div></div>
  </div>
  <div style="position:absolute;left:44px;right:44px;bottom:54px;background:#26392F;color:#F4F6EC;border-radius:7px;padding:12px 16px;display:flex;justify-content:space-between;align-items:center">
    <div style="font-size:15px;font-family:'SimSun',serif">「不知道就说不知道，比编一个数更专业。」</div>
    <div style="font-size:8.5px;color:#C9DCB1;letter-spacing:.1em">SCENDANCE</div>
  </div>
  <div style="position:absolute;left:44px;right:44px;bottom:18px;font-size:8.5px;color:#8A9286;display:flex;justify-content:space-between">
    <span>证据：docs/04 · docs/01 · README.md</span><span>第 {p+1} / 2 页</span></div>
</div>""", A4W, A4H))
    return pages


if __name__ == "__main__":
    render([card_front(), card_back()], OUT / "01-口径卡-A5.pdf", A5W, A5H, "01-口径卡-A5.html")
    render([onepager_front(), onepager_back()], OUT / "04-一页纸-A4.pdf", A4W, A4H, "04-一页纸-A4.html")
    render([ros_page1(), ros_page2()], OUT / "03-run-of-show-10min.pdf", A4W, A4H, "03-run-of-show-10min.html")
    render(faq_pages(), OUT / "06-FAQ-20问.pdf", A4W, A4H, "06-FAQ-20问.html")
