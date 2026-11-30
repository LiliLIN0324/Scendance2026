'use client';

/**
 * 冷启动卡片的场地候选：不再手写「室内 12×9 / 室内 10×8 / 户外 20×14」这类预设搭配，
 * 只列本机真实资产里的米制尺寸。
 *
 * 2026-11-30 用户拍板：卡片里的搭配不该是编的，改从真实条目派生。
 * 目前全仓只有实景/高斯扫描带真实长宽（`ScannedVenue.meters`，来自资产 lod 包围盒）。
 * 案例的尺寸只能靠方案边界事后推算（`replica-kit` 的 boundary 含 15 米边距），
 * 示例高斯场景只登记了高度基准 —— 两者都不是场地真实尺寸，按「没有就不编」的口径不进候选。
 */
import { listScannedVenues } from './venue-scans';

export type PlanVenueOption = {
  id: string;
  /** 资产名（缺名字时是「实景扫描 MM/DD」）。 */
  label: string;
  /** 尺寸短语；同时充当生成的句子片段，能被 `parseBriefSentence` 读回长宽。 */
  phrase: string;
  length: number;
  depth: number;
  source: 'scan';
  assetId: string;
};

/** 冷启动卡不做长列表。 */
export const PLAN_VENUE_LIMIT = 6;

function round(value: number): number {
  return Math.round(value * 10) / 10;
}

function usableMeters(meters: { width: number; depth: number } | undefined): { width: number; depth: number } | null {
  if (!meters) return null;
  if (!Number.isFinite(meters.width) || !Number.isFinite(meters.depth)) return null;
  if (meters.width <= 0 || meters.depth <= 0) return null;
  return meters;
}

/** 新到旧（`listScannedVenues` 已按 savedAt 降序），只收尺寸齐全的。 */
export function listPlanVenueOptions(): PlanVenueOption[] {
  const options: PlanVenueOption[] = [];
  for (const venue of listScannedVenues()) {
    const meters = usableMeters(venue.meters);
    if (!meters) continue;
    const length = round(meters.width);
    const depth = round(meters.depth);
    options.push({
      id: `scan:${venue.assetId}`,
      label: venue.name,
      phrase: `${length}×${depth} 米`,
      length,
      depth,
      source: 'scan',
      assetId: venue.assetId,
    });
    if (options.length >= PLAN_VENUE_LIMIT) break;
  }
  return options;
}
