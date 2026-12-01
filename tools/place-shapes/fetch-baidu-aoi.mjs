#!/usr/bin/env node
/**
 * 百度 AOI（场地边界）→ GCJ-02 → public.place_shapes。
 *
 * 为什么有它：`/api/place-shape` 的真实轮廓只从 OSM 取（photon + Overpass），
 * 郊野场地在 OSM 里常常只有一个 node（青山湖水上森林就是：node 13788964901，
 * leisure=park，无面），搜索能命中、框永远出不来。百度 Web 端的 `qt=ext` 会给出
 * POI 的 AOI 多边形（`content.geo`，type=4），是目前唯一能拿到的「这块地的框」。
 *
 * 口径与边界（先读再用）：
 * - 这是**非公开接口**：无配额、无 SLA、随时可能加大风控。只在离线批量场景用，
 *   不要在运行时按用户请求实时调用（产品里那条链路会因此变慢且不可控）。
 * - 抓到的框是**百度认定的 POI 范围**（景区/园区整体），不是活动作业面；
 *   入库后仍要人工收边。`--apply` 前请先看 `--geojson` 导出的形状。
 * - 换算：百度 MC（墨卡托米）→ GCJ-02 直接复用服务端 `functions/api/baidu-aoi.ts`
 *   的 `mcToGcj`（百度官方 MC2LL 分段常量 + 标准 BD09→GCJ 反偏移），全国一套公式。
 *   旧版是按杭州三点线性拟合的直线，出了杭州就漂：上海东方明珠实测偏 172 m
 *   （东 60 / 北 162），纬度再拉开会到公里级——不要再往回改。
 *
 * 用法：
 *   node tools/place-shapes/fetch-baidu-aoi.mjs --name "青山湖水上森林"          # 预演，只打印
 *   node tools/place-shapes/fetch-baidu-aoi.mjs --names "A,B,C" --out .temp/x.json
 *   node tools/place-shapes/fetch-baidu-aoi.mjs --from-file names.txt --geojson .temp/aoi.geojson
 *   node tools/place-shapes/fetch-baidu-aoi.mjs --name "青山湖水上森林" --apply   # 真写库
 *   node tools/place-shapes/fetch-baidu-aoi.mjs --name "X" --apply --overwrite    # 覆盖已有行
 *   node tools/place-shapes/fetch-baidu-aoi.mjs --reconvert                      # 按现行换算重算库里 baidu:* 行（预演）
 *   node tools/place-shapes/fetch-baidu-aoi.mjs --reconvert --apply               # 同上，真写库
 *
 * 安全默认：库里已有**同名**行（含人工描边）时跳过，不覆盖——自动抓的 AOI
 * 面积通常大于人工收过边的作业面，覆盖等于把好数据换成糙数据。
 * 凭据只从环境变量或根 .env.local 读，不打印。
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
// Node ≥24 直接跑 .ts（与 extract-aoi.mjs 同一做法）：换算只有一份实现，脚本不再另抄一套。
import { mcToGcj } from '../../functions/api/baidu-aoi.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36';
const HEADERS = { 'User-Agent': UA, Referer: 'https://map.baidu.com/' };
const SUGGEST_DELAY_MS = 250;

/** 与 functions/api/place-stock-config.ts 的默认库一致（线上 Function 读的就是它）。 */
const DEFAULT_SUPABASE_URL = 'https://wkhfvnzgopjdzxlmycks.supabase.co';

const MIN_AREA_M2 = 200;          // 比这更小的多半是单个亭子/门牌，不当场地
const MAX_AREA_M2 = 5_000_000;    // 5 km² 以上多半是区域级地块，不当场地
const MIN_POINTS = 3;

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

/** MC → GCJ-02：[lng, lat]，实现见 `functions/api/baidu-aoi.ts` 的 `mcToGcj`。 */
function toGcj(x, y) {
  const gcj = mcToGcj(x, y);
  return [gcj.lng, gcj.lat];
}

/** 与服务端 normalizeShapeName 完全一致（functions/api/place-shape.ts）。 */
export function normalizeShapeName(value) {
  return String(value ?? '').toLowerCase().replace(/[\s\u3000·．.,，()（）\-—_/]+/g, '');
}

/** 百度 `qt=ext` 的 geo："4|w,s;e,n|1-x1,y1,x2,y2;…" → 环数组（MC 米）。 */
export function parseBaiduGeo(geo) {
  const parts = String(geo ?? '').split('|');
  if (parts.length < 3) return null;
  const rings = [];
  for (const segment of parts.slice(2)) {
    for (const chunk of segment.split(';')) {
      const cleaned = chunk.replace(/^\d+-/, '').trim();
      if (!cleaned) continue;
      const nums = cleaned.split(',').map(Number);
      if (nums.length < MIN_POINTS * 2 || nums.length % 2 !== 0) continue;
      const ring = [];
      for (let i = 0; i < nums.length; i += 2) {
        if (!Number.isFinite(nums[i]) || !Number.isFinite(nums[i + 1])) continue;
        ring.push({ x: nums[i], y: nums[i + 1] });
      }
      if (ring.length >= MIN_POINTS) rings.push(ring);
    }
  }
  if (rings.length === 0) return null;
  return { type: Number(parts[0]), rings };
}

/** MC 面积（米²，墨卡托口径）——只用来挑最大的环，真实面积另算。 */
function mcRingArea(ring) {
  let twice = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]; const b = ring[(i + 1) % ring.length];
    twice += a.x * b.y - b.x * a.y;
  }
  return Math.abs(twice) / 2;
}

/** GCJ 环的真实面积（米²，等距圆柱近似）。 */
export function ringAreaM2(polygon) {
  if (polygon.length < 3) return 0;
  const lat0 = polygon[0][1];
  const kx = Math.cos((lat0 * Math.PI) / 180) * 111320;
  let twice = 0;
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i]; const b = polygon[(i + 1) % polygon.length];
    twice += (a[0] * kx) * (b[1] * 110540) - (b[0] * kx) * (a[1] * 110540);
  }
  return Math.abs(twice) / 2;
}

/** 自交检测（与服务端 simpleFootprint 同口径的轻量版）。 */
export function isSimpleRing(polygon) {
  const pts = polygon.length > 3
    && polygon[0][0] === polygon[polygon.length - 1][0]
    && polygon[0][1] === polygon[polygon.length - 1][1]
    ? polygon.slice(0, -1)
    : polygon;
  if (pts.length < 3) return false;
  if (new Set(pts.map(p => `${p[0]},${p[1]}`)).size !== pts.length) return false;
  const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  for (let i = 0; i < pts.length; i += 1) {
    for (let j = i + 2; j < pts.length; j += 1) {
      if (i === 0 && j === pts.length - 1) continue;
      const a = pts[i]; const b = pts[(i + 1) % pts.length];
      const c = pts[j]; const d = pts[(j + 1) % pts.length];
      if (cross(a, b, c) * cross(a, b, d) < 0 && cross(c, d, a) * cross(c, d, b) < 0) return false;
    }
  }
  return true;
}

function meterBox(polygon) {
  let west = Infinity; let south = Infinity; let east = -Infinity; let north = -Infinity;
  for (const [lng, lat] of polygon) {
    west = Math.min(west, lng); east = Math.max(east, lng);
    south = Math.min(south, lat); north = Math.max(north, lat);
  }
  const latMid = (north + south) / 2;
  return {
    bounds: [west, south, east, north].map(v => Number(v.toFixed(6))),
    widthM: Math.round((east - west) * 111320 * Math.cos((latMid * Math.PI) / 180)),
    depthM: Math.round((north - south) * 110540),
  };
}

function readEnvLocal() {
  const env = {};
  for (const name of ['.env.local', '.env']) {
    try {
      for (const line of readFileSync(resolve(ROOT, name), 'utf8').split(/\r?\n/)) {
        const hit = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)$/);
        if (!hit) continue;
        env[hit[1]] ??= hit[2].trim().replace(/^["']|["']$/g, '');
      }
    } catch { /* 没有就继续用真实环境变量 */ }
  }
  return env;
}

function credentials() {
  const file = readEnvLocal();
  const pick = key => process.env[key] || file[key] || '';
  // 与 functions/api/place-stock-config.ts 同一默认库：线上 Function 读库用的就是它，
  // 这里沿用同一口径，避免「脚本写 A 库、线上读 B 库」这种只能靠回读才发现的分叉。
  const url = pick('SUPABASE_URL') || pick('NEXT_PUBLIC_SUPABASE_URL') || DEFAULT_SUPABASE_URL;
  const writeKey = pick('SUPABASE_SERVICE_ROLE_KEY');
  const readKey = writeKey || pick('NEXT_PUBLIC_SUPABASE_ANON_KEY') || pick('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY');
  return { url: url ? url.replace(/\/$/, '') : '', writeKey, readKey, urlFromEnv: !!(pick('SUPABASE_URL') || pick('NEXT_PUBLIC_SUPABASE_URL')) };
}

function parseArgs(argv) {
  const out = { names: [], apply: false, overwrite: false, reconvert: false, find: '', recent: 0, geojson: '', out: '', file: '', limit: 0 };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--apply') out.apply = true;
    else if (arg === '--overwrite') out.overwrite = true;
    else if (arg === '--reconvert') out.reconvert = true;
    else if (arg === '--find') out.find = String(argv[++i] ?? '').trim();
    else if (arg === '--recent') out.recent = Math.max(1, Number(argv[++i] ?? 10));
    else if (arg === '--name') out.names.push(String(argv[++i] ?? '').trim());
    else if (arg === '--names') out.names.push(...String(argv[++i] ?? '').split(',').map(s => s.trim()));
    else if (arg === '--from-file') out.file = resolve(process.cwd(), argv[++i] ?? '');
    else if (arg === '--geojson') out.geojson = resolve(process.cwd(), argv[++i] ?? '');
    else if (arg === '--out') out.out = resolve(process.cwd(), argv[++i] ?? '');
    else if (arg === '--limit') out.limit = Math.max(0, Number(argv[++i] ?? 0));
  }
  return out;
}

async function jsonFetch(url, timeoutMs = 25000) {
  const response = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

/** 名称 → 百度 uid（取建议第一条）。 */
export async function baiduSuggest(name) {
  const url = `https://map.baidu.com/su?wd=${encodeURIComponent(name)}&cid=289&type=0&pc_ver=2&newmap=1&ie=utf-8&oue=1&fromproduct=jsapi&res=api`;
  const body = await jsonFetch(url, 20000);
  const first = (body?.s ?? [])[0];
  if (!first) return null;
  const [, city, district, label, , uid] = first.split('$');
  return { uid, label, city, district };
}

/** uid → 百度 POI 的 MC 点（用于定位校验）。 */
export async function baiduPoiPoint(name, uid) {
  const url = `https://map.baidu.com/?qt=s&wd=${encodeURIComponent(name)}&c=289&src=0&pn=0&sug=0&l=12&ie=utf-8&oue=1&fromproduct=jsapi&res=api&newmap=1`;
  const body = await jsonFetch(url);
  const hit = (body?.content ?? []).find(item => item?.uid === uid) ?? null;
  const match = hit?.geo ? String(hit.geo).match(/^\d+\|(-?[\d.]+),(-?[\d.]+)/) : null;
  return match ? { x: Number(match[1]), y: Number(match[2]), name: hit.name, addr: hit.addr ?? '' } : null;
}

/** uid → AOI 多边形（GCJ-02）。最大的环当外轮廓。 */
export async function baiduAoi(uid) {
  const body = await jsonFetch(`https://map.baidu.com/?qt=ext&uid=${uid}&ext_ver=new&l=18`);
  const geo = body?.content?.geo;
  if (!geo) return null;
  const parsed = parseBaiduGeo(geo);
  if (!parsed) return null;
  const rings = parsed.rings.map(ring => ({ ring, area: mcRingArea(ring) })).sort((a, b) => b.area - a.area);
  const polygon = rings[0].ring.map(point => toGcj(point.x, point.y));
  return { geoType: parsed.type, ringCount: rings.length, polygon };
}

/** 一个名字走完整条链：建议 → AOI → 换算 → 质量门。 */
export async function fetchAoi(name) {
  const suggestion = await baiduSuggest(name);
  if (!suggestion) return { name, error: '百度没有这个地名' };
  const point = await baiduPoiPoint(suggestion.label, suggestion.uid);
  const aoi = await baiduAoi(suggestion.uid);
  if (!aoi) return { name, matchedName: suggestion.label, error: '这个 POI 没有 AOI 边界（百度只给了点）' };
  const polygon = aoi.polygon;
  const areaM2 = ringAreaM2(polygon);
  if (polygon.length < MIN_POINTS) return { name, error: `边界只有 ${polygon.length} 点` };
  if (!isSimpleRing(polygon)) return { name, error: '边界自交，不能用' };
  if (areaM2 < MIN_AREA_M2) return { name, error: `面积 ${Math.round(areaM2)} ㎡，太小` };
  if (areaM2 > MAX_AREA_M2) return { name, error: `面积 ${Math.round(areaM2)} ㎡，超过 5 km²，像区域级地块` };
  const { bounds, widthM, depthM } = meterBox(polygon);
  return {
    name,
    matchedName: suggestion.label,
    district: `${suggestion.city ?? ''}${suggestion.district ?? ''}`,
    uid: suggestion.uid,
    address: point?.addr ?? '',
    polygon,
    bounds,
    areaM2: Math.round(areaM2),
    size: `${widthM}×${depthM} m`,
    ringCount: aoi.ringCount,
  };
}

async function existingRow(url, readKey, nameNorm) {  if (!url || !readKey) return null;
  try {
    const response = await fetch(`${url}/rest/v1/place_shapes?name_norm=eq.${encodeURIComponent(nameNorm)}&select=name,pts,polygon`, {
      headers: { apikey: readKey, ...(readKey.startsWith('eyJ') ? { Authorization: `Bearer ${readKey}` } : {}) },
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) return null;
    const rows = await response.json();
    return Array.isArray(rows) && rows.length > 0 ? rows[0] : null;
  } catch {
    return null; // 读不到不阻塞：交给 --overwrite 语义，宁可跳过
  }
}

async function upsertRow(url, writeKey, row) {
  const endpoint = `${url}/rest/v1/place_shapes?on_conflict=name_norm`;
  const headers = {
    apikey: writeKey,
    Authorization: `Bearer ${writeKey}`,
    'Content-Type': 'application/json',
    Prefer: 'resolution=merge-duplicates,return=representation',
  };
  const body = JSON.stringify(row);
  let response = await fetch(endpoint, { method: 'POST', headers, body });
  let text = await response.text();
  // 线上表没有 name_norm 唯一索引（PostgREST 回 400 / 42P10，不是 409），
  // 走「先删同名再插」——与 upsert-place-shape.mjs 同口径，同名多行本来就允许共存。
  const noUniqueKey = response.status === 409 || text.includes('42P10');
  if (!response.ok && noUniqueKey) {
    await fetch(`${url}/rest/v1/place_shapes?name_norm=eq.${encodeURIComponent(row.name_norm)}`, {
      method: 'DELETE', headers: { apikey: writeKey, Authorization: `Bearer ${writeKey}` },
    });
    response = await fetch(`${url}/rest/v1/place_shapes`, { method: 'POST', headers, body });
    text = await response.text();
  }
  return { ok: response.ok, status: response.status, text: text.slice(0, 200) };
}

/**
 * 把库里所有 `baidu:<uid>` 行按**现行换算**重算一遂（修旧版杭州拟合写下的漂移）。
 *
 * 为什么不用 --overwrite 重跑名字：名字链要再过一道百度 suggest，同名/别名会换 uid；
 * 库里 id 里已经带着 uid，按 uid 重新取形是同一个对象，改完新旧可比（打出位移米数）。
 * 默认只读预演；加 --apply 才 PATCH。位移 < 0.5 m 的行不动。
 */
/**
 * 只读查库：--recent N 看最近写入的行，--find 关键词 按名字模糊查。
 * 用来回答「刚加的那条到底进没进库、id 前缀是 osm 还是 baidu」。
 */
async function inspectRows({ find, recent }) {
  const { url, readKey } = credentials();
  if (!url || !readKey) {
    console.log('缺少读库凭据：需要 SUPABASE_URL + anon/SERVICE_ROLE key。');
    process.exitCode = 1;
    return;
  }
  const params = new URLSearchParams({
    select: 'id,name,name_norm,bounds,created_at',
    order: 'created_at.desc',
    limit: String(recent || 10),
  });
  if (find) params.set('name', `ilike.*${find}*`);
  const response = await fetch(`${url}/rest/v1/place_shapes?${params}`, {
    headers: { apikey: readKey, Authorization: `Bearer ${readKey}` },
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) {
    console.log(`查库失败 ${response.status}：${(await response.text()).slice(0, 200)}`);
    process.exitCode = 1;
    return;
  }
  const rows = await response.json();
  if (!Array.isArray(rows) || rows.length === 0) {
    console.log(find ? `库里没有名字含「${find}」的行。` : '库里没读到行。');
    return;
  }
  console.log(`共 ${rows.length} 行（${find ? `名字含「${find}」` : '按 created_at 倒序'}）：`);
  for (const row of rows) {
    const b = Array.isArray(row.bounds) ? row.bounds.slice(0, 4).join(',') : '?';
    console.log(`  ${row.created_at}  ${row.id}  ${row.name}  [${b}]`);
  }
}

async function reconvertBaiduRows({ apply, limit, find }) {
  const { url, writeKey, readKey } = credentials();
  if (!url || !readKey) {
    console.log('缺少读库凭据：需要 SUPABASE_URL + anon/SERVICE_ROLE key。');
    process.exitCode = 1;
    return;
  }
  if (apply && !writeKey) {
    console.log('缺少写库凭据：--apply 需要 SUPABASE_SERVICE_ROLE_KEY。');
    process.exitCode = 1;
    return;
  }
  // 这张表**没有主键/索引**（迁移 20261112191350 已记明），按 id 区间/前缀查都是全表扫，
  // 30 万行直接 57014 超时。只能按 created_at 窗口取，或按名字模糊查（走 pg_trgm）。
  const params = new URLSearchParams({
    select: 'id,name,name_norm,bounds',
    order: 'created_at.desc',
    limit: String(limit > 0 ? limit : 500),
  });
  if (find) params.set('name', `ilike.*${find}*`);
  const response = await fetch(`${url}/rest/v1/place_shapes?${params}`, {
    headers: { apikey: readKey, Authorization: `Bearer ${readKey}` },
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) {
    console.log(`读库失败 ${response.status}：${(await response.text()).slice(0, 200)}`);
    process.exitCode = 1;
    return;
  }
  const all = await response.json();
  const rows = Array.isArray(all) ? all.filter(row => String(row.id ?? '').startsWith('baidu:')) : [];
  if (rows.length === 0) {
    // 区分「真没有」和「读不到」：还能拿到样本 id 就说明读得动，只是没这类行。
    const probe = await fetch(`${url}/rest/v1/place_shapes?select=id,name&limit=3`, {
      headers: { apikey: readKey, Authorization: `Bearer ${readKey}` },
      signal: AbortSignal.timeout(15000),
    });
    const sample = probe.ok ? await probe.json() : null;
    console.log(Array.isArray(sample) && sample.length
      ? `库里没有 baidu:* 行，无需重算。样本 id：${sample.map(r => r.id).join(', ')}`
      : `库里没有 baidu:* 行，且样本读数失败（${probe.status}）：${(await probe.text()).slice(0, 160)}`);
    return;
  }
  console.log(`取到 ${rows.length} 条 baidu 行（${apply ? '写入' : '预演，不写库'}）：\n`);
  let changed = 0;
  for (const row of rows) {
    const uid = String(row.id ?? '').slice('baidu:'.length);
    if (!uid) continue;
    const aoi = await baiduAoi(uid);
    if (!aoi) {
      console.log(`  跳过 ${row.name}：百度现在取不到 AOI`);
      continue;
    }
    const polygon = aoi.polygon;
    if (polygon.length < MIN_POINTS || !isSimpleRing(polygon)) {
      console.log(`  跳过 ${row.name}：新几何不合格（${polygon.length} 点/自交）`);
      continue;
    }
    const { bounds } = meterBox(polygon);
    const old = Array.isArray(row.bounds) ? row.bounds : null;
    const move = old && old.length === 4
      ? Math.hypot(
        ((bounds[0] + bounds[2]) / 2 - (old[0] + old[2]) / 2) * 111320 * Math.cos((bounds[1] * Math.PI) / 180),
        ((bounds[1] + bounds[3]) / 2 - (old[1] + old[3]) / 2) * 110540,
      )
      : Infinity;
    if (move < 0.5) {
      console.log(`  = ${row.name}：已是最新换算（位移 ${move.toFixed(1)} m）`);
      continue;
    }
    // 旧拟合的偏差随距离增长，但不会到公里以上（国内最多几公里）。位移特别大的
    // 基本都是 uid 现在指向了另一个对象（改名/合并/取到区域面），不能默默覆盖。
    if (move > 2000) {
      console.log(`  ! ${row.name}：位移 ${move.toFixed(0)} m 超 2 km，疑似 uid 换了对象，跳过等人工核对`);
      continue;
    }
    changed += 1;
    console.log(`  ${apply ? '改' : '将改'} ${row.name}：位移 ${Number.isFinite(move) ? move.toFixed(0) + ' m' : '（无旧 bounds）'}`);
    if (!apply) continue;
    const patch = await fetch(`${url}/rest/v1/place_shapes?id=eq.${encodeURIComponent(row.id)}`, {
      method: 'PATCH',
      headers: {
        apikey: writeKey,
        Authorization: `Bearer ${writeKey}`,
        'Content-Type': 'application/json',
        Prefer: 'return=minimal',
      },
      body: JSON.stringify({
        polygon,
        bounds,
        center_lng: Number(((bounds[0] + bounds[2]) / 2).toFixed(6)),
        center_lat: Number(((bounds[1] + bounds[3]) / 2).toFixed(6)),
        pts: polygon.length,
      }),
      signal: AbortSignal.timeout(20000),
    });
    console.log(`     ${patch.status}`);
    if (!patch.ok) console.log(`     失败：${(await patch.text()).slice(0, 160)}`);
    await sleep(SUGGEST_DELAY_MS);
  }
  console.log(`\n${apply ? '已改' : '待改'} ${changed} 条，共 ${rows.length} 条。${apply ? '' : ' 加 --apply 写库。'}`);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.reconvert) {
    await reconvertBaiduRows({ apply: args.apply, limit: args.limit, find: args.find });
    return;
  }
  if (args.find || args.recent) {
    await inspectRows({ find: args.find, recent: args.recent });
    return;
  }
  const names = [...args.names];
  if (args.file) {
    // 两种来源都吃：一行一个名字（手写清单），或 {name,lng,lat} 的 JSONL / JSON 数组
    // （表格导出给运营的场地清单就是这种形状）。
    const text = readFileSync(args.file, 'utf8').trim();
    const wholeArray = text.startsWith('[')
      ? (() => { try { const parsed = JSON.parse(text); return Array.isArray(parsed) ? parsed : null; } catch { return null; } })()
      : null;
    if (wholeArray) {
      for (const item of wholeArray) {
        const name = String(item?.name ?? '').trim();
        if (name) names.push(name);
      }
    } else {
      for (const line of text.split(/\r?\n/)) {
        const value = line.trim();
        if (!value || value.startsWith('#')) continue;
        if (value.startsWith('{')) {
          try {
            const name = String(JSON.parse(value)?.name ?? '').trim();
            if (name) names.push(name);
            continue;
          } catch { /* 不是 JSON 就当普通名字 */ }
        }
        names.push(value);
      }
    }
  }
  const unique = [...new Set(names.filter(n => n.length >= 2 && n.length <= 60))];
  if (unique.length === 0) {
    console.log('没有要查的名字。用法：--name "场地名" / --names "A,B" / --from-file names.txt');
    process.exitCode = 1;
    return;
  }
  const targets = args.limit > 0 ? unique.slice(0, args.limit) : unique;

  const { url, writeKey, readKey } = credentials();
  const results = [];
  for (const name of targets) {
    try {
      const hit = await fetchAoi(name);
      results.push(hit);
      if (hit.error) console.log(`✗ ${name}：${hit.error}`);
      else console.log(`✓ ${hit.name} → 百度「${hit.matchedName}」${hit.district} ${hit.size} ${hit.areaM2} ㎡ ${hit.polygon.length} 点`);
    } catch (error) {
      results.push({ name, error: error instanceof Error ? error.message : String(error) });
      console.log(`✗ ${name}：${error instanceof Error ? error.message : error}`);
    }
    await sleep(SUGGEST_DELAY_MS); // 别连续打人家的接口
  }

  const ok = results.filter(r => !r.error);
  if (args.geojson && ok.length > 0) {
    writeFileSync(args.geojson, JSON.stringify({
      type: 'FeatureCollection',
      features: ok.map(r => ({
        type: 'Feature',
        properties: { name: r.name, matchedName: r.matchedName, baiduUid: r.uid, source: 'baidu-aoi', crs: 'gcj-02', areaM2: r.areaM2 },
        geometry: { type: 'Polygon', coordinates: [[...r.polygon, r.polygon[0]]] },
      })),
    }, null, 1), 'utf8');
    console.log(`\nGeoJSON → ${args.geojson}`);
  }
  if (args.out) {
    writeFileSync(args.out, JSON.stringify(results, null, 1), 'utf8');
    console.log(`结果 → ${args.out}`);
  }

  if (!args.apply) {
    console.log(`\n预演：${ok.length} 条可入库（${results.length - ok.length} 条跳过）。加 --apply 写库。`);
    return;
  }
  if (!url || !writeKey) {
    console.log('\n缺少写库凭据：需要 SUPABASE_SERVICE_ROLE_KEY（anon key 写不进去）。');
    const file = readEnvLocal();
    const have = ['SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY']
      .filter(key => process.env[key] || file[key]);
    console.log(`当前探测到的相关变量：${have.length ? have.join(', ') : '（无）'}`);
    process.exitCode = 1;
    return;
  }

  console.log('\n写库：');
  for (const item of ok) {
    const nameNorm = normalizeShapeName(item.name);
    if (!args.overwrite) {
      const exists = await existingRow(url, readKey, nameNorm);
      if (exists) {
        console.log(`  跳过 ${item.name}：库里已有同名行（${Array.isArray(exists.polygon) ? exists.polygon.length : '?'} 点）。要覆盖加 --overwrite`);
        continue;
      }
    }
    const [west, south, east, north] = item.bounds;
    // 字段契约以库里真实行为准（2026-11-27 实测）：id / center_lng / center_lat / pts 均为 NOT NULL。
    // id 用 `baidu:<uid>`，与库内既有的 `osm:W…` 同构，一看就知道是哪条链进来的。
    const row = {
      id: `baidu:${item.uid}`,
      name: item.name,
      name_norm: nameNorm,
      kind: 'area',
      center_lng: Number(((west + east) / 2).toFixed(6)),
      center_lat: Number(((south + north) / 2).toFixed(6)),
      polygon: item.polygon,
      bounds: item.bounds,
      pts: item.polygon.length,
    };
    const result = await upsertRow(url, writeKey, row);
    console.log(`  ${result.ok ? '写入' : '失败'} ${item.name} → ${result.status} ${result.text}`);
  }
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
