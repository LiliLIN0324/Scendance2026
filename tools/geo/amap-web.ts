/**
 * 高德地图 Web 服务（基础服务）调用层：地理编码 / 逆地理编码 / 关键词地点检索 / 路线规划 / IP 定位。
 *
 * 放在 `tools/` 的原因：这是离线脚本与作业工具用的客户端，不是 Pages Function 的对外契约。
 * 已有同源 Pages 端点（`functions/api/amap-geocode.ts`、`amap-place.ts`）继续服务浏览器；
 * 本层给脚本用，两者共用同一套 Key 取值顺序（`amapKeyFromEnv`），不另起一套环境变量名。
 *
 * 硬约束：
 * 1. **不编造**：只封装路径已实测的接口。高德用 `status` 字符串表示成败（成功 "1" / 失败 "0"），
 *    非成功一律抛 `AmapApiError`，不拿空数组冒充「没搜到」。
 * 2. **不静默降级**：没有 Key 直接抛 `AmapConfigError`。
 * 3. **不放大压力**：单次超时 + 可选 `minIntervalMs` 刹车，默认不并发。
 *
 * 坐标：高德全线 GCJ-02，顺序是 `lng,lat`（与百度 `lat,lng` 相反，别串）。
 *
 * 实测（2026-12-02，假 Key）：五条路径都回 `{"status":"0","info":"INVALID_USER_KEY","infocode":"10001"}`
 * —— 路由存在、Key 在服务端校验；**成功响应体尚未验证**，需真 Key 才能跑通。
 */

import { amapKeyFromEnv, type AmapServerEnv } from '../../functions/api/amap-env.ts';

export interface LatLng {
  lng: number;
  lat: number;
}

export interface AmapClientOptions {
  /** 直接给 Key；不给就从 `env` 里按 `amapKeyFromEnv` 的顺序取。 */
  key?: string;
  env?: AmapServerEnv;
  /** 默认 https://restapi.amap.com */
  baseUrl?: string;
  /** 单次超时，默认 8000 ms（与 `functions/api/amap-geocode.ts` 一致）。 */
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  /** 两次请求最小间隔（ms），默认 0。批量检索按配额自行设值。 */
  minIntervalMs?: number;
}

/** 没有 Key：调用前就能判定的配置问题。 */
export class AmapConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AmapConfigError';
  }
}

/** 高德返回非成功状态。`infocode` / `info` 原样保留。 */
export class AmapApiError extends Error {
  readonly infocode: string;
  readonly info: string;
  readonly url: string;
  readonly hint: string;

  constructor(infocode: string, info: string, url: string) {
    const hint = hintFor(info);
    super(`高德接口返回 status=0：${info || '（无 info）'}（infocode=${infocode || '未知'}）${hint ? `｜${hint}` : ''}`);
    this.name = 'AmapApiError';
    this.infocode = infocode;
    this.info = info;
    this.url = url;
    this.hint = hint;
  }
}

/** 只看 `info` 的字面含义，不维护 infocode 释义表。 */
function hintFor(info: string): string {
  if (/INVALID_USER_KEY|USERKEY|INVALID_USER_SCODE/i.test(info)) {
    return '凭据问题：确认 AMAP_KEY（或 AMAP_STATIC_KEY）属于已开通对应服务的应用，且 Web 服务额度未用尽。';
  }
  if (/QUERY_OVER_LIMIT|LIMIT|PRIVILEGE|DAILY/i.test(info)) {
    return '配额或权限受限：降低并发、隔日重试，或在控制台提额/开通该服务。';
  }
  if (/INVALID_PARAMS|MISSING_REQUIRED_PARAMS/i.test(info)) {
    return '参数不合法：按提示检查必填项与取值格式。';
  }
  return '';
}

const DEFAULT_BASE = 'https://restapi.amap.com';
const DEFAULT_TIMEOUT_MS = 8000;

type QueryValue = string | number | boolean | undefined | null;

function buildUrl(baseUrl: string, path: string, params: Record<string, QueryValue>): string {
  const url = new URL(path, baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`);
  for (const [name, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue;
    url.searchParams.set(name, String(value));
  }
  return url.toString();
}

/** 高德 `location` 形参是 `lng,lat`。 */
function formatPoint(point: LatLng, field: string): string {
  const { lng, lat } = point;
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
    throw new AmapConfigError(`${field} 需要有限数值的 lng/lat，收到 ${JSON.stringify(point)}`);
  }
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    throw new AmapConfigError(`${field} 超出经纬度范围：${lng},${lat}`);
  }
  return `${lng},${lat}`;
}

/** 解析高德 "lng,lat" 字符串；格式不对给 NaN，由调用方判。 */
export function parseAmapPoint(raw: unknown): LatLng {
  if (typeof raw !== 'string') return { lng: NaN, lat: NaN };
  const [lngRaw, latRaw] = raw.split(',');
  return { lng: Number(lngRaw), lat: Number(latRaw) };
}

/** 解析 AOI/面 的 "lng,lat;lng,lat" 折线串。 */
export function parseAmapPolygon(raw: unknown): LatLng[] {
  if (typeof raw !== 'string' || !raw) return [];
  return raw
    .split(';')
    .map((pair) => parseAmapPoint(pair.trim()))
    .filter((point) => Number.isFinite(point.lng) && Number.isFinite(point.lat));
}

export class AmapClient {
  /** 真私有字段：`private` 只是编译期修饰，运行时仍可被 JSON.stringify 带出去。 */
  #key: string;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly minIntervalMs: number;
  private lastCallAt = 0;

  constructor(options: AmapClientOptions = {}) {
    const key = String(options.key ?? amapKeyFromEnv(options.env ?? {})).trim();
    if (!key) {
      throw new AmapConfigError(
        '缺少高德 Key：传 --key，或在 .env.local 里配 AMAP_KEY / AMAP_STATIC_KEY（也可 NEXT_PUBLIC_ 前缀），' +
          '并用 node --env-file-if-exists=.env.local 启动。',
      );
    }
    this.#key = key;
    this.baseUrl = options.baseUrl ?? DEFAULT_BASE;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
    this.minIntervalMs = Math.max(0, options.minIntervalMs ?? 0);
  }

  private async throttle(): Promise<void> {
    if (this.minIntervalMs <= 0 || this.lastCallAt === 0) return;
    const wait = this.lastCallAt + this.minIntervalMs - Date.now();
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
  }

  async get<T>(path: string, params: Record<string, QueryValue>): Promise<T> {
    await this.throttle();
    const url = buildUrl(this.baseUrl, path, { ...params, key: this.#key });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    let response: Response;
    try {
      response = await this.fetchImpl(url, { signal: controller.signal, headers: { Accept: 'application/json' } });
    } catch (error) {
      if (controller.signal.aborted) throw new AmapApiError('', `请求超时（${this.timeoutMs} ms）`, url);
      throw new AmapApiError('', error instanceof Error ? error.message : String(error), url);
    } finally {
      clearTimeout(timer);
      this.lastCallAt = Date.now();
    }

    const text = await response.text();
    if (!response.ok) throw new AmapApiError('', `HTTP ${response.status}：${text.slice(0, 160)}`, url);
    let payload: unknown;
    try {
      payload = JSON.parse(text);
    } catch {
      throw new AmapApiError('', `非 JSON 响应：${text.slice(0, 160)}`, url);
    }
    const body = payload as { status?: string; info?: string; infocode?: string };
    // 高德成功是 status "1"；"0" 是失败。缺字段按失败处理，不猜。
    if (String(body.status) !== '1') {
      throw new AmapApiError(String(body.infocode ?? ''), String(body.info ?? ''), url);
    }
    return payload as T;
  }

  /** 地理编码：结构化地址 → 坐标（GCJ-02）。 */
  async geocode(address: string, options: { city?: string } = {}): Promise<GeocodeResult[]> {
    const trimmed = String(address ?? '').trim();
    if (!trimmed) throw new AmapConfigError('geocode 需要非空 address');
    const body = await this.get<{
      geocodes?: Array<{
        formatted_address?: string;
        province?: string;
        city?: string;
        district?: string;
        location?: string;
        level?: string;
      }>;
    }>('v3/geocode/geo', { address: trimmed, city: options.city });
    return (body.geocodes ?? []).map((item) => {
      const point = parseAmapPoint(item.location);
      return {
        formattedAddress: String(item.formatted_address ?? ''),
        province: String(item.province ?? ''),
        city: String(item.city ?? ''),
        district: String(item.district ?? ''),
        level: String(item.level ?? ''),
        lng: point.lng,
        lat: point.lat,
      };
    });
  }

  /**
   * 逆地理编码：坐标 → 地址，`extensions=all` 时顺带取 pois 与 aois。
   *
   * **AOI 只有属性、没有面（2026-12-02 实测）**：花家山庄/西湖风景名胜区/雅谷泉山庄三条 aoi
   * 的 `polygon` 全为空。要真实边界仍走百度 AOI 那条链（`functions/api/baidu-aoi.ts`），
   * 不要据本接口拼一个「面」出来。
   */
  async reverseGeocode(
    point: LatLng,
    options: { radius?: number; extensions?: 'base' | 'all' } = {},
  ): Promise<ReverseResult> {
    const location = formatPoint(point, 'reverseGeocode');
    const body = await this.get<{
      regeocode?: {
        formatted_address?: string;
        addressComponent?: Record<string, unknown>;
        pois?: Array<Record<string, unknown>>;
        aois?: Array<Record<string, unknown>>;
      };
    }>('v3/geocode/regeo', {
      location,
      radius: options.radius,
      extensions: options.extensions ?? 'all',
    });
    const component = (body.regeocode?.addressComponent ?? {}) as Record<string, unknown>;
    const aois = (body.regeocode?.aois ?? []).map((item) => ({
      id: String(item.id ?? ''),
      name: String(item.name ?? ''),
      area: String(item.area ?? ''),
      type: String(item.type ?? ''),
      polygon: parseAmapPolygon(item.polygon),
    }));
    return {
      formattedAddress: String(body.regeocode?.formatted_address ?? ''),
      province: String(component.province ?? ''),
      city: String(component.city ?? ''),
      district: String(component.district ?? ''),
      street: String(component.streetNumber && typeof component.streetNumber === 'object'
        ? (component.streetNumber as Record<string, unknown>).street ?? ''
        : component.streetNumber ?? ''),
      adcode: String(component.adcode ?? ''),
      pois: body.regeocode?.pois ?? [],
      aois,
    };
  }

  /** 关键词地点检索（城市内）。`types` 是高德 POI 分类码，如 060000 购物。 */
  async searchPlaces(
    keywords: string,
    options: { city?: string; types?: string; page?: number; offset?: number; extensions?: 'base' | 'all' } = {},
  ): Promise<PlaceSearchResult> {
    const trimmed = String(keywords ?? '').trim();
    if (!trimmed) throw new AmapConfigError('searchPlaces 需要非空 keywords');
    const body = await this.get<{
      count?: string;
      pois?: Array<Record<string, string>>;
    }>('v3/place/text', {
      keywords: trimmed,
      city: options.city,
      types: options.types,
      page: options.page,
      offset: options.offset,
      extensions: options.extensions ?? 'base',
    });
    const results = (body.pois ?? []).map((item) => {
      const point = parseAmapPoint(item.location);
      return {
        id: String(item.id ?? ''),
        name: String(item.name ?? ''),
        type: String(item.type ?? ''),
        typecode: String(item.typecode ?? ''),
        address: String(item.address ?? ''),
        province: String(item.pname ?? ''),
        city: String(item.cityname ?? ''),
        district: String(item.adname ?? ''),
        lng: point.lng,
        lat: point.lat,
      };
    });
    return { count: Number(body.count ?? results.length), results };
  }

  /** 路线规划：步行 / 驾车 / 骑行。公交要城市参数、响应不同，未实现。 */
  async direction(mode: DirectionMode, origin: LatLng, destination: LatLng): Promise<DirectionResult> {
    const from = formatPoint(origin, 'direction.origin');
    const to = formatPoint(destination, 'direction.destination');
    const body = await this.get<{
      route?: { paths?: Array<{ distance?: string; duration?: string; steps?: unknown[] }> };
    }>(`v3/direction/${mode}`, { origin: from, destination: to });
    const paths = (body.route?.paths ?? []).map((path) => ({
      distance: Number(path.distance ?? 0),
      duration: Number(path.duration ?? 0),
      steps: Array.isArray(path.steps) ? path.steps.length : 0,
    }));
    return { mode, paths };
  }

  /** IP 定位：公网 IP → 省市；不传 ip 按请求来源判。 */
  async ipLocation(ip?: string): Promise<IpLocationResult> {
    const body = await this.get<{
      province?: string | string[];
      city?: string | string[];
      adcode?: string;
      rectangle?: string;
    }>('v3/ip', { ip });
    const first = (value: string | string[] | undefined): string =>
      Array.isArray(value) ? String(value[0] ?? '') : String(value ?? '');
    return {
      province: first(body.province),
      city: first(body.city),
      adcode: String(body.adcode ?? ''),
      rectangle: String(body.rectangle ?? ''),
    };
  }
}

export type DirectionMode = 'walking' | 'driving' | 'bicycling';

export interface GeocodeResult {
  formattedAddress: string;
  province: string;
  city: string;
  district: string;
  level: string;
  lng: number;
  lat: number;
}

export interface AmapPoi {
  id: string;
  name: string;
  area: string;
  type: string;
  /** 高德 regeo 实测不返回该字段，恒为空数组；保留是为了拿到真字段时不用改类型。 */
  polygon: LatLng[];
}

export interface ReverseResult {
  formattedAddress: string;
  province: string;
  city: string;
  district: string;
  street: string;
  adcode: string;
  pois: Array<Record<string, unknown>>;
  aois: AmapPoi[];
}

export interface PlaceItem {
  id: string;
  name: string;
  type: string;
  typecode: string;
  address: string;
  province: string;
  city: string;
  district: string;
  lng: number;
  lat: number;
}

export interface PlaceSearchResult {
  count: number;
  results: PlaceItem[];
}

export interface DirectionPath {
  distance: number;
  duration: number;
  steps: number;
}

export interface DirectionResult {
  mode: DirectionMode;
  paths: DirectionPath[];
}

export interface IpLocationResult {
  province: string;
  city: string;
  adcode: string;
  rectangle: string;
}

/** 建客户端；没 Key 当场抛 `AmapConfigError`。 */
export function createAmapClient(options: AmapClientOptions = {}): AmapClient {
  return new AmapClient(options);
}
