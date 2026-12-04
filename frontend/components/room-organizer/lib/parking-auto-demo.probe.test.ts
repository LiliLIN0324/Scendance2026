import { describe, it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { autoParkingLayout, type AutoParkingResult } from './parking-auto-layout';

type P = { x: number; y: number };

function rectRing(width: number, height: number, angleDeg = 0, offset: P = { x: 0, y: 0 }): P[] {
  const r = (angleDeg * Math.PI) / 180;
  const cos = Math.cos(r);
  const sin = Math.sin(r);
  return [
    { x: 0, y: 0 }, { x: width, y: 0 }, { x: width, y: height }, { x: 0, y: height },
  ].map(p => ({
    x: offset.x + (p.x - width / 2) * cos - (p.y - height / 2) * sin,
    y: offset.y + (p.x - width / 2) * sin + (p.y - height / 2) * cos,
  }));
}

const STALL = { widthM: 2.5, depthM: 5.3 };
const LOT = rectRing(46, 40, -10);

function esc(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function poly(points: readonly P[], map: (p: P) => P, attrs: string): string {
  return `<polygon points="${points.map(p => { const q = map(p); return `${q.x.toFixed(1)},${q.y.toFixed(1)}`; }).join(' ')}" ${attrs}/>`;
}

/** 车身：长边必须沿本地 X 轴，再按 rotationDeg 转——与产品 vehicle-markers 的「长边沿朝向」一致。 */
function carSvg(result: AutoParkingResult, map: (p: P) => P, scale: number): string {
  const halfL = (STALL.depthM / 2) * scale;
  const halfW = (STALL.widthM / 2) * scale;
  return result.stalls.map((stall) => {
    const c = map(stall.position);
    return `<g transform="translate(${c.x.toFixed(1)},${c.y.toFixed(1)}) rotate(${stall.rotationDeg.toFixed(2)})">`
      + `<rect x="${(-halfL).toFixed(1)}" y="${(-halfW).toFixed(1)}" width="${(halfL * 2).toFixed(1)}" height="${(halfW * 2).toFixed(1)}" rx="1.6" fill="#eaf1fb" stroke="#8fb0dc" stroke-width="0.9"/>`
      + `<rect x="${(halfL * 0.34).toFixed(1)}" y="${(-halfW * 0.7).toFixed(1)}" width="${(halfL * 0.26).toFixed(1)}" height="${(halfW * 1.4).toFixed(1)}" fill="#c9dcf3"/>`
      + `</g>`;
  }).join('');
}

function panel(result: AutoParkingResult, title: string, note: string): string {
  const pad = 18;
  const xs = LOT.map(p => p.x);
  const ys = LOT.map(p => p.y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const width = 424;
  const height = 360;
  const scale = Math.min((width - pad * 2) / (maxX - minX), (height - pad * 2) / (maxY - minY));
  const map = (p: P): P => ({
    x: pad + (p.x - minX) * scale + ((width - pad * 2) - (maxX - minX) * scale) / 2,
    y: pad + (maxY - p.y) * scale + ((height - pad * 2) - (maxY - minY) * scale) / 2,
  });

  const aisleRects = result.aisles.map((lane) => {
    const a = map(lane.from);
    const b = map(lane.to);
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
    return `<g transform="translate(${a.x.toFixed(1)},${a.y.toFixed(1)}) rotate(${angle.toFixed(2)})">`
      + `<rect x="0" y="${(-lane.widthM * scale / 2).toFixed(1)}" width="${len.toFixed(1)}" height="${(lane.widthM * scale).toFixed(1)}" fill="#0000" stroke="#b9c2cf" stroke-width="0.8" stroke-dasharray="5 4"/>`
      + `<line x1="0" y1="0" x2="${len.toFixed(1)}" y2="0" stroke="#c9d2de" stroke-width="1" stroke-dasharray="8 6"/>`
      + `</g>`;
  }).join('');

  const driveSvg = result.driveway
    ? (() => {
        const a = map(result.driveway!.from);
        const b = map(result.driveway!.to);
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const len = Math.hypot(dx, dy);
        const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
        return `<g transform="translate(${a.x.toFixed(1)},${a.y.toFixed(1)}) rotate(${angle.toFixed(2)})">`
          + `<rect x="0" y="${(-result.driveway!.widthM * scale / 2).toFixed(1)}" width="${len.toFixed(1)}" height="${(result.driveway!.widthM * scale).toFixed(1)}" fill="#f59e0b22" stroke="#f59e0b" stroke-width="1"/>`
          + `</g>`;
      })()
    : '';

  return `<figure class="panel">
  <figcaption><b>${esc(title)}</b><span>${esc(note)}</span></figcaption>
  <svg viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="${esc(title)}">
    ${poly(LOT, map, 'fill="#f2f7f2" stroke="#c9d9cd" stroke-width="1"')}
    ${poly(result.usable, map, 'fill="none" stroke="#2f6b4c" stroke-width="1.4" stroke-dasharray="7 5"')}
    ${aisleRects}
    ${carSvg(result, map, scale)}
    ${driveSvg}
  </svg>
</figure>`;
}

describe('停车场预览出图', () => {
  it('写 design-drafts/parking-auto-2026-12-04.html', () => {
    const entrance = { x: 0, y: -40 / 2 + 0.2 };
    const variants = [90, 60, 45].map((angleDeg) => autoParkingLayout({
      area: LOT, stall: STALL, aisleM: 6, angleDeg, setbackM: 2, entrance,
    }));
    const names: Record<number, string> = { 90: '90° 垂直', 60: '60° 斜列', 45: '45° 斜列' };
    const notes = variants.map((v) => `${v.stalls.length} 个 · ${v.singleRow ? '单排' : `${v.bands} 对`}`);

    const html = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1"/>
<title>停车场自动排布 · 90/60/45</title>
<style>
  :root{--ink:#141416;--muted:#6b7280;--hair:#e4e4e7;--green:#1f7a4d;}
  *{box-sizing:border-box}
  body{margin:0;background:#fbfbfa;color:var(--ink);font:13px/1.55 "Segoe UI","PingFang SC","Microsoft YaHei",system-ui,sans-serif}
  .wrap{max-width:1400px;margin:0 auto;padding:26px 32px 30px}
  h1{font-size:19px;margin:0 0 4px}
  .sub{color:var(--muted);margin:0 0 18px}
  .grid{display:grid;grid-template-columns:repeat(3,1fr);gap:14px}
  .panel{margin:0;background:#fff;border:1px solid var(--hair);border-radius:12px;padding:10px 10px 4px;box-shadow:0 1px 2px #00000008}
  .panel figcaption{display:flex;justify-content:space-between;align-items:baseline;padding:2px 4px 6px}
  .panel figcaption b{font-size:13px}
  .panel figcaption span{font-size:11.5px;color:var(--muted)}
  .panel svg{display:block}
  .card{grid-column:span 3;background:#fff;border:1px solid var(--hair);border-radius:12px;padding:12px 14px;display:flex;gap:22px;align-items:center}
  .card b{font-size:12px;color:var(--muted);font-weight:600}
  .kv{display:flex;flex-direction:column;gap:2px}
  .kv span{font-size:13px}
  .note{margin-top:14px;color:var(--muted);font-size:12px}
  .note b{color:var(--ink)}
</style></head>
<body><div class="wrap">
  <h1>停车场自动排布 · 同一块地，三种车位角</h1>
  <p class="sub">46×40 m 场地、−10° 斜置，四周退 2 m，车道 6 m，入口在下边中点。车头都朝自己那条车道。</p>
  <div class="grid">
    ${variants.map((v, i) => panel(v, names[v.angleDeg]!, notes[i]!)).join('\n')}
    <div class="card">
      <div class="kv"><b>场地</b><span>46 × 40 m · 斜 −10°</span></div>
      <div class="kv"><b>车位</b><span>2.5 × 5.3 m</span></div>
      <div class="kv"><b>车道</b><span>6.0 m</span></div>
      <div class="kv"><b>退缩</b><span>2.0 m</span></div>
      <div class="kv"><b>排向</b><span>${variants[0]!.rowAngleDeg.toFixed(0)}°（最长边）</span></div>
      <div class="kv"><b>出入口</b><span>下边中点 · 接入车道 6 m</span></div>
    </div>
  </div>
  <p class="note"><b>口径：</b>退缩线内一个车位角都不许越界 → 取最长边当排向 → 一个「对停组」= 一排车 + 车道 + 一排车，组与组背靠背各自朝自己那条车道 → 出入口拉一条 6 m 接入车道，压到的车位整格丢弃。斜列的车位间距按 宽/sin(角度) 放大，斜三角区被四角校验裁掉。</p>
</div></body></html>`;

    writeFileSync('../design-drafts/parking-auto-2026-12-04.html', html, 'utf8');
  });
});
