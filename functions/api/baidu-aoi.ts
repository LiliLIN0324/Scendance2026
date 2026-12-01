/**
 * 百度 AOI：Supabase 库存没中时，按场地名取一次真实边界（GCJ-02），写进 place_shapes。
 *
 * 2026-12-02 用户拍板检索优先级：**库存 → 百度 AOI**（OSM 已全量入库，不再外查）。
 * 所以这里拆成两步：
 * `fetchBaiduAoiRow` 只取形，调用方可以当场返回；`persistBaiduAoiRow` 只入库，
 * 由 `/api/place-shape` 丢进 waitUntil 异步跑，不占响应时间。
 *
 * 三条硬约束：
 * 1. **写库不阻塞响应**：取形在请求内完成，入库在 waitUntil 里跑，失败静默。
 * 2. **不覆盖已有数据**：只在库里没有同名行时写。人工描过边的作业面比景区 AOI 细，
 *    自动抓的绝不能盖掉它。
 * 3. **不放大外部压力**：同一 isolate 内同名 10 分钟内只试一次；单次总预算 9 s；
 *    百度只给点没有 AOI 的场地直接放弃，不做二次猜测。
 *
 * 坐标：百度 `qt=ext` 的 geo 是 BD09 墨卡托米，按官方 MC2LL 常量反算 BD09 再转 GCJ-02；
 * 全国同一套公式（杭州植物园残差 43 m，东方明珠/天安门/广州塔 20–45 m），不再用按杭州三点
 * 拟合的直线——那条出了杭州会漂到公里级。这是底稿精度，不是测量精度，入库后仍以人工收边为准。
 */

export interface BaiduAoiEnv {
  SUPABASE_URL?: string;
  NEXT_PUBLIC_SUPABASE_URL?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?: string;
  NEXT_PUBLIC_SUPABASE_ANON_KEY?: string;
}

/** 与 functions/api/place-stock-config.ts 的默认库一致（线上 Function 读的就是它）。 */
const DEFAULT_SUPABASE_URL = 'https://wkhfvnzgopjdzxlmycks.supabase.co';

/** MC(BD09 墨卡托米) → BD09LL 的分段系数（百度官方 convertor 常量）。 */
const MC2LL = [
  [1.410526172116255e-8, 8.98305509648872e-6, -1.9939833816331, 200.9824383106796, -187.2403703815547, 91.6087516669843, -23.38765649603339, 2.57121317296198, -0.03801003308653, 17337981.2],
  [-7.435856389565537e-9, 8.983055097726239e-6, -0.78625201886289, 96.32687599759846, -1.85204757529826, -59.36935905485877, 47.40033549296737, -16.50741931063887, 2.28786674699375, 10260144.86],
  [-3.030883460898826e-8, 8.98305509983578e-6, 0.30071316287616, 59.74293618442277, 7.357984074871, -25.38371002664745, 13.45380521110908, -3.29883767235584, 0.32710905363475, 6856817.37],
  [-1.981981304930552e-8, 8.983055099779535e-6, 0.03278182852591, 40.31678527705744, 0.65659298677277, -4.44255534477492, 0.85341911805263, 0.12923347998204, -0.04625736007561, 4482777.06],
  [3.09191371068437e-9, 8.983055096812155e-6, 6.995724062e-5, 23.10934304144901, -2.3663490511e-4, -0.6321817810242, -0.00663494467273, 0.03430082397953, -0.00466043876332, 2555164.4],
  [2.890871144776878e-9, 8.983055095805407e-6, -3.068298e-8, 7.47137025468032, -3.53937994e-6, -0.02145144861037, -1.234426596e-5, 1.0322952773e-4, -3.23890364e-6, 826088.5],
];
const MC_BANDS = [12890594.86, 8362377.87, 5591021, 3481989.83, 1678043.12, 0];

/**
 * MC → GCJ-02：先按百度官方 MC2LL 反算 BD09，再走标准 BD09→GCJ 反偏移。
 * 旧版是按杭州三点线性拟合，出了杭州会漂到公里级；这组常量在东方明珠/天安门/广州塔
 * 实测 20–45 m，杭州植物园残差 43 m（测试钉住）。
 */
export function mcToGcj(x: number, y: number): { lng: number; lat: number } {
  let row = MC2LL[MC2LL.length - 1]!;
  for (let i = 0; i < MC_BANDS.length; i += 1) {
    if (Math.abs(y) >= MC_BANDS[i]!) { row = MC2LL[i]!; break; }
  }
  const bdLng = Math.sign(x) * (row[0]! + row[1]! * Math.abs(x));
  const t = Math.abs(y) / row[9]!;
  const bdLat = Math.sign(y) * (row[2]! + row[3]! * t + row[4]! * t ** 2 + row[5]! * t ** 3
    + row[6]! * t ** 4 + row[7]! * t ** 5 + row[8]! * t ** 6);
  const X_PI = (Math.PI * 3000) / 180;
  const px = bdLng - 0.0065;
  const py = bdLat - 0.006;
  const z = Math.sqrt(px * px + py * py) - 0.00002 * Math.sin(py * X_PI);
  const theta = Math.atan2(py, px) - 0.000003 * Math.cos(px * X_PI);
  return {
    lng: Number((z * Math.cos(theta)).toFixed(6)),
    lat: Number((z * Math.sin(theta)).toFixed(6)),
  };
}

const BAIDU_TIMEOUT_MS = 9000;
const MIN_AREA_M2 = 200;
const MAX_AREA_M2 = 5_000_000;
const ATTEMPT_TTL_MS = 10 * 60 * 1000;
const ATTEMPT_CACHE_MAX = 200;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36';

interface McPoint { x: number; y: number }

/** 百度 `qt=ext` 的 geo："4|w,s;e,n|1-x1,y1,x2,y2;…" → 各环的 MC 点列。 */
export function parseBaiduGeo(geo: unknown): { type: number; rings: McPoint[][] } | null {
  const parts = String(geo ?? '').split('|');
  if (parts.length < 3) return null;
  const rings: McPoint[][] = [];
  for (const segment of parts.slice(2)) {
    for (const chunk of segment.split(';')) {
      const cleaned = chunk.replace(/^\d+-/, '').trim();
      if (!cleaned) continue;
      const numbers = cleaned.split(',').map(Number);
      if (numbers.length < 6 || numbers.length % 2 !== 0) continue;
      const ring: McPoint[] = [];
      for (let i = 0; i < numbers.length; i += 2) {
        const x = numbers[i]!;
        const y = numbers[i + 1]!;
        if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
        ring.push({ x, y });
      }
      if (ring.length >= 3) rings.push(ring);
    }
  }
  return rings.length > 0 ? { type: Number(parts[0]), rings } : null;
}

function mcRingArea(ring: readonly McPoint[]): number {
  let twice = 0;
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    twice += a.x * b.y - b.x * a.y;
  }
  return Math.abs(twice) / 2;
}

/** GCJ 环真实面积（米²，等距圆柱近似）。 */
export function ringAreaM2(polygon: readonly (readonly [number, number])[]): number {
  if (polygon.length < 3) return 0;
  const lat0 = polygon[0]![1];
  const kx = Math.cos((lat0 * Math.PI) / 180) * 111320;
  let twice = 0;
  for (let i = 0; i < polygon.length; i += 1) {
    const a = polygon[i]!;
    const b = polygon[(i + 1) % polygon.length]!;
    twice += (a[0] * kx) * (b[1] * 110540) - (b[0] * kx) * (a[1] * 110540);
  }
  return Math.abs(twice) / 2;
}

/** 自交检测（与服务端 simpleFootprint 同口径的轻量版）：自交的框不能入库。 */
export function isSimpleRing(polygon: readonly (readonly [number, number])[]): boolean {
  const pts = polygon.length > 3
    && polygon[0]![0] === polygon[polygon.length - 1]![0]
    && polygon[0]![1] === polygon[polygon.length - 1]![1]
    ? polygon.slice(0, -1)
    : polygon;
  if (pts.length < 3) return false;
  if (new Set(pts.map(p => `${p[0]},${p[1]}`)).size !== pts.length) return false;
  const cross = (a: readonly [number, number], b: readonly [number, number], c: readonly [number, number]) =>
    (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  for (let i = 0; i < pts.length; i += 1) {
    for (let j = i + 2; j < pts.length; j += 1) {
      if (i === 0 && j === pts.length - 1) continue;
      const a = pts[i]!;
      const b = pts[(i + 1) % pts.length]!;
      const c = pts[j]!;
      const d = pts[(j + 1) % pts.length]!;
      if (cross(a, b, c) * cross(a, b, d) < 0 && cross(c, d, a) * cross(c, d, b) < 0) return false;
    }
  }
  return true;
}

export interface PlaceAoiRow {
  id: string;
  name: string;
  name_norm: string;
  kind: 'area';
  center_lng: number;
  center_lat: number;
  polygon: [number, number][];
  bounds: [number, number, number, number];
  pts: number;
}

/** 与服务端 normalizeShapeName 同口径。 */
export function normalizeAoiName(value: string): string {
  return String(value ?? '').toLowerCase().replace(/[\s\u3000·．.,，()（）\-—_/]+/g, '');
}

/**
 * geo → 入库行；不合格返回 null。取 MC 面积最大的环当外轮廓，
 * 面积门槛与脚本一致：太小是亭子/门牌，太大是区域级地块。
 */
export function aoiRowFromGeo(geo: unknown, name: string, uid: string): PlaceAoiRow | null {
  const parsed = parseBaiduGeo(geo);
  if (!parsed) return null;
  const rings = parsed.rings
    .map(ring => ({ ring, area: mcRingArea(ring) }))
    .sort((a, b) => b.area - a.area);
  const outer = rings[0];
  if (!outer) return null;

  const polygon: [number, number][] = [];
  for (const point of outer.ring) {
    const gcj = mcToGcj(point.x, point.y);
    if (!Number.isFinite(gcj.lng) || !Number.isFinite(gcj.lat)) continue;
    polygon.push([gcj.lng, gcj.lat]);
  }
  if (polygon.length < 3) return null;
  if (!isSimpleRing(polygon)) return null;
  const areaM2 = ringAreaM2(polygon);
  if (areaM2 < MIN_AREA_M2 || areaM2 > MAX_AREA_M2) return null;

  let west = Infinity; let south = Infinity; let east = -Infinity; let north = -Infinity;
  for (const [lng, lat] of polygon) {
    west = Math.min(west, lng); east = Math.max(east, lng);
    south = Math.min(south, lat); north = Math.max(north, lat);
  }
  // 与库内既有行（含脚本写的那批）同口径：存不闭合环，最后一点不与首点重复。
  if (polygon.length > 3) {
    const head = polygon[0]!;
    const tail = polygon[polygon.length - 1]!;
    if (head[0] === tail[0] && head[1] === tail[1]) polygon.pop();
  }
  return {
    id: `baidu:${uid}`,
    name,
    name_norm: normalizeAoiName(name),
    kind: 'area',
    center_lng: Number(((west + east) / 2).toFixed(6)),
    center_lat: Number(((south + north) / 2).toFixed(6)),
    polygon, // 不闭合环（首尾不重复），与库内既有行一致
    bounds: [
      Number(west.toFixed(6)), Number(south.toFixed(6)),
      Number(east.toFixed(6)), Number(north.toFixed(6)),
    ],
    pts: polygon.length,
  };
}

export interface BaiduSuggestion { uid: string; label: string; city: string; district: string }

/**
 * 建议词取前若干条（百度 Web 端内部接口，非公开 API）。
 * `cid=0` 全国召回，不再写死杭州（289）；同名异地由 `near` 在取形时筛掉。
 */
export async function baiduSuggest(name: string, fetchImpl: typeof fetch, signal: AbortSignal):
  Promise<BaiduSuggestion[]> {
  const url = `https://map.baidu.com/su?wd=${encodeURIComponent(name)}&cid=0&type=0&pc_ver=2&newmap=1&ie=utf-8&oue=1&fromproduct=jsapi&res=api`;
  const response = await fetchImpl(url, { headers: { 'User-Agent': UA, Referer: 'https://map.baidu.com/' }, signal });
  if (!response.ok) return [];
  const body = await response.json() as { s?: string[] };
  const suggestions: BaiduSuggestion[] = [];
  for (const item of (body.s ?? []).slice(0, 8)) {
    const fields = String(item).split('$');
    const uid = fields[5];
    const label = (fields[3] ?? '').trim();
    if (!uid || !label) continue;
    suggestions.push({
      uid,
      label,
      city: (fields[0] ?? '').trim(),
      district: (fields[1] ?? '').trim(),
    });
  }
  return suggestions;
}

export async function baiduGeo(uid: string, fetchImpl: typeof fetch, signal: AbortSignal): Promise<unknown | null> {
  const url = `https://map.baidu.com/?qt=ext&uid=${uid}&ext_ver=new&l=18`;
  const response = await fetchImpl(url, { headers: { 'User-Agent': UA, Referer: 'https://map.baidu.com/' }, signal });
  if (!response.ok) return null;
  const body = await response.json() as { content?: { geo?: string } };
  return body.content?.geo ?? null;
}

/** isolate 内去重：同名 10 分钟内只试一次，避免同一场地被反复搜索时连续打百度。 */
const attempts = new Map<string, number>();

function recentlyAttempted(key: string): boolean {
  const now = Date.now();
  const at = attempts.get(key);
  if (at != null && now - at < ATTEMPT_TTL_MS) return true;
  if (attempts.size >= ATTEMPT_CACHE_MAX) {
    for (const [k, t] of attempts) if (now - t >= ATTEMPT_TTL_MS) attempts.delete(k);
    if (attempts.size >= ATTEMPT_CACHE_MAX) attempts.delete(attempts.keys().next().value as string);
  }
  attempts.set(key, now);
  return false;
}

function stockConfig(env: BaiduAoiEnv): { url: string; readKey: string; writeKey: string } | null {
  const writeKey = env.SUPABASE_SERVICE_ROLE_KEY ?? '';
  const readKey = writeKey || env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';
  const url = (env.SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL || DEFAULT_SUPABASE_URL).replace(/\/$/, '');
  if (!url || !readKey) return null;
  return { url, readKey, writeKey };
}

function authHeaders(key: string): Record<string, string> {
  return { apikey: key, ...(key.startsWith('eyJ') ? { Authorization: `Bearer ${key}` } : {}) };
}

async function alreadyStocked(
  url: string, readKey: string, nameNorm: string, fetchImpl: typeof fetch, signal: AbortSignal,
): Promise<boolean> {
  const response = await fetchImpl(`${url}/rest/v1/place_shapes?name_norm=eq.${encodeURIComponent(nameNorm)}&select=name&limit=1`, {
    headers: authHeaders(readKey), signal,
  });
  if (!response.ok) return true; // 读不确定就当已有：宁可不写，也不覆盖人工数据
  const rows = await response.json() as unknown;
  return Array.isArray(rows) && rows.length > 0;
}

async function insertRow(
  url: string, writeKey: string, row: PlaceAoiRow, fetchImpl: typeof fetch, signal: AbortSignal,
): Promise<boolean> {
  const headers = {
    ...authHeaders(writeKey),
    'Content-Type': 'application/json',
    Prefer: 'resolution=merge-duplicates,return=minimal',
  };
  const body = JSON.stringify(row);
  // 线上表没有 name_norm 唯一索引：PostgREST 回 400/42P10，退回「先删同名再插」。
  let response = await fetchImpl(`${url}/rest/v1/place_shapes?on_conflict=name_norm`, { method: 'POST', headers, body, signal });
  if (!response.ok) {
    const text = await response.text();
    if (!text.includes('42P10') && response.status !== 409) return false;
    await fetchImpl(`${url}/rest/v1/place_shapes?name_norm=eq.${encodeURIComponent(row.name_norm)}`, {
      method: 'DELETE', headers: authHeaders(writeKey), signal,
    });
    response = await fetchImpl(`${url}/rest/v1/place_shapes`, { method: 'POST', headers, body, signal });
  }
  return response.ok;
}

export type AoiIngestResult = 'written' | 'skipped-existing' | 'skipped-recent' | 'skipped-no-key' | 'missed' | 'failed';

/**
 * 只取形：百度建议 → AOI → 换算/质量门。永不抛错。
 * 默认按同名 10 分钟去重（失败也冷却），避免每次搜索都打百度。
 */
export async function fetchBaiduAoiRow(
  name: string,
  fetchImpl: typeof fetch,
  signal: AbortSignal,
  options: { dedupe?: boolean; near?: { lng: number; lat: number } } = {},
): Promise<PlaceAoiRow | null> {
  const queryName = name.split('|')[0]?.trim() ?? '';
  if (queryName.length < 2 || queryName.length > 60) return null;
  if (options.dedupe !== false && recentlyAttempted(normalizeAoiName(queryName))) return null;
  try {
    const suggestions = await baiduSuggest(queryName, fetchImpl, signal);
    // 全国召回会有同名异地：有 near 时逐个试，只取真正罩住检索点的那条。
    const candidates = options.near ? suggestions.slice(0, 6) : suggestions.slice(0, 1);
    for (const suggestion of candidates) {
      const geo = await baiduGeo(suggestion.uid, fetchImpl, signal);
      if (!geo) continue;
      const row = aoiRowFromGeo(geo, queryName, suggestion.uid);
      if (!row) continue;
      if (options.near && !boundsCoverPoint(row.bounds, options.near)) continue;
      return row;
    }
    return null;
  } catch {
    return null;
  }
}

/** AOI 边界是否罩住检索点（±0.01°，约 1 km）；用来筛掉同名异地。 */
export function boundsCoverPoint(
  bounds: readonly [number, number, number, number],
  near: { lng: number; lat: number },
  tolerance = 0.01,
): boolean {
  const [west, south, east, north] = bounds;
  return near.lng >= west - tolerance && near.lng <= east + tolerance
    && near.lat >= south - tolerance && near.lat <= north + tolerance;
}

/** 入库：insert-only，已有同名行跳过（保护人工描边）。永不抛错。 */
export async function persistBaiduAoiRow(
  row: PlaceAoiRow,
  env: BaiduAoiEnv,
  fetchImpl: typeof fetch,
  signal: AbortSignal,
): Promise<Exclude<AoiIngestResult, 'skipped-recent' | 'missed'>> {
  const stock = stockConfig(env);
  if (!stock?.writeKey) return 'skipped-no-key';
  try {
    if (await alreadyStocked(stock.url, stock.readKey, row.name_norm, fetchImpl, signal)) return 'skipped-existing';
    return (await insertRow(stock.url, stock.writeKey, row, fetchImpl, signal)) ? 'written' : 'failed';
  } catch {
    return 'failed';
  }
}

/**
 * 一次补库：取形 + 入库。保留给脚本式调用；线上检索走上面两步（先返回后入库）。
 */
export async function ingestBaiduAoi(
  name: string,
  env: BaiduAoiEnv,
  fetchImpl: typeof fetch = fetch,
): Promise<AoiIngestResult> {
  const queryName = name.split('|')[0]?.trim() ?? '';
  if (queryName.length < 2 || queryName.length > 60) return 'missed';
  if (!stockConfig(env)?.writeKey) return 'skipped-no-key';
  if (recentlyAttempted(normalizeAoiName(queryName))) return 'skipped-recent';

  const signal = AbortSignal.timeout(BAIDU_TIMEOUT_MS);
  const row = await fetchBaiduAoiRow(queryName, fetchImpl, signal, { dedupe: false });
  if (!row) return 'missed';
  return persistBaiduAoiRow(row, env, fetchImpl, signal);
}
