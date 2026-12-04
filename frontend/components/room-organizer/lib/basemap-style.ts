/**
 * 户外底图的唯一记录：地图 / 卫星 / 深色 / 纸面。
 *
 * 为什么要有这一份（2026-11-23 分支 05da6612，2026-12-01 移植时保留 main 的「深色」档）：
 * 工作台曾把「卫星」记成全球卫星（Esri World Imagery），评审页又按同一种选择铺高德卫星，
 * 两套影像在画布右侧接出可见色缝。根因不是取瓦片的函数写错，而是「选择」与「图源」各有
 * 一张平行表。现在只有这一份：一种选择对应一个图源 id，任何消费方都经这里换成瓦片。
 *
 * 2026-11-30（`aac622e7` / #210）第四档由「浅色」改为「深色」：快捷条与评审页的第四格
 * 现在是 Carto 深色。旧链接、旧偏好里的 `carto-light` 仍能读、仍铺 Carto 浅色，
 * 只是不再作为新选项写入——所以它留在这里当**旧值**，不另开一张表。
 *
 * 锚点仍是 GCJ-02，这里不改投影：
 * - 境内「地图 / 卫星」用高德，网格本身就是 GCJ-02，取瓦片不做 WGS 平移；
 * - 「深色 / 浅色」是 Carto（WGS-84），取瓦片仍走既有的 `alignedTileCenter`，
 *   杭州一带那约 500 米的偏移留在对齐函数里，不在这里取消；
 * - 境外高德没有瓦片，卫星 / 地图仍由 `sourceForLocation` 换成 Esri / OSM。
 *   那是这一份解析在境外的结果，不是第二种被记下来的选择。
 */

import { sourceForLocation } from './basemap-alignment';
import type { PlanGroundSource } from './plan-ground-capture';
import { PROBE_PUBLIC_SOURCES, type ProbePublicSource } from './tdt-probe';

/** 可选的四档，顺序即界面顺序。 */
export const BASEMAP_STYLES = ['map', 'satellite', 'dark', 'paper'] as const;
export type BasemapStyle = (typeof BASEMAP_STYLES)[number];

/** 旧链接与旧偏好里的「浅色」：能读、能铺，但不再作为新选项。 */
export type LegacyBasemapStyle = 'light';

/** 一切可能被读到的底图选择（含旧值）。 */
export type RecordedBasemapStyle = BasemapStyle | LegacyBasemapStyle;

/** 会取瓦片的那几种（纸面之外）。 */
export type RecordedImageryStyle = Exclude<RecordedBasemapStyle, 'paper'>;

export const BASEMAP_LABEL: Record<RecordedBasemapStyle, string> = {
  map: '地图',
  satellite: '卫星',
  dark: '深色',
  /** 旧链接。快捷条与新评审页不再提供这一档。 */
  light: '浅色',
  paper: '纸面',
};

/** 每种影像选择在记盘时对应的那一个图源 id（境外换源发生在取瓦片时，不写进偏好）。 */
export const BASEMAP_SOURCE = {
  map: 'amap-streets',
  satellite: 'amap-satellite',
  dark: 'carto-dark',
  light: 'carto-light',
} as const satisfies Record<RecordedImageryStyle, PlanGroundSource>;

/** 记下的「选择」本身。读盘时优先看它，避免又从旧图源 id 猜出第二种卫星。 */
export const BASEMAP_STYLE_STORAGE_KEY = 'scendance-basemap-style-v1';

export function isRecordedImageryStyle(value: unknown): value is RecordedImageryStyle {
  return value === 'map' || value === 'satellite' || value === 'dark' || value === 'light';
}

/**
 * 旧图源 id 归到四档。
 * 全球卫星 / 天地图影像 / 高德卫星都是「卫星」；Carto 深色是「深色」，Carto 浅色是旧值「浅色」；
 * 其余街道、矢量、OSM 都是「地图」。
 */
export function styleFromProvider(source: string | null | undefined): RecordedImageryStyle {
  if (source === 'amap-satellite' || source === 'esri-satellite' || source === 'img') return 'satellite';
  if (source === 'carto-dark') return 'dark';
  // 2026-12-05：夜间图源算「深色」；白模归「地图」（它不是暗色，不自带注记）。
  if (source === 'amap-night') return 'dark';
  if (source === 'carto-light') return 'light';
  return 'map';
}

/** 纸面优先；否则按图源归类。评审页快照与工作台图层用同一条规则。 */
export function styleFromGround(mode: string | null | undefined, source: string | null | undefined): RecordedBasemapStyle {
  if (mode === 'paper') return 'paper';
  return styleFromProvider(source);
}

/** 记盘用的图源 id。Esri / 天地图 / OSM 都收成该选择的唯一源。 */
export function canonicalPlanGroundSource(source: string | null | undefined): PlanGroundSource {
  return BASEMAP_SOURCE[styleFromProvider(source)];
}

/**
 * 一种选择 → 一块地方实际要铺的那一个瓦片源。
 * 纸面没有瓦片。境内卫星是高德卫星；境外同一选择才换成 Esri / OSM。
 */
export function tileSourceForBasemapStyle(
  style: RecordedBasemapStyle,
  lng: number | null | undefined,
  lat: number | null | undefined,
): ProbePublicSource | null {
  if (style === 'paper') return null;
  const requested = BASEMAP_SOURCE[style];
  const resolved = sourceForLocation(requested, lng, lat);
  return (PROBE_PUBLIC_SOURCES as readonly string[]).includes(resolved)
    ? resolved as ProbePublicSource
    : requested;
}