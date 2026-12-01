/**
 * 附图事实 → 引擎（2026-12-01 用户拍板 ② 的第二段：VLM 只交「图里能当事实的东西」，
 * 几何照样引擎算）。
 *
 * 契约侧只让模型填四类可观测事实 + 方位（`facts.siteHints`）：入口、台阶、硬化地面、软地。
 * 没有任何数值——尺寸、坐标、距离由这里按**边界 bbox** 换成禁排边带，交给分区/家具引擎。
 * 图上看不出来就没有这条事实，宁可少一句不可多编一条。
 */
import type { PlanPoint } from '../../../../supabase/functions/_shared/site-plan';

export type ImageHintKind = 'entrance' | 'steps' | 'hard-ground' | 'soft-ground';
export type ImageHintSide =
  | 'north' | 'south' | 'east' | 'west'
  | 'north-east' | 'north-west' | 'south-east' | 'south-west' | 'center';

export interface ImageSiteHint {
  kind: ImageHintKind;
  side: ImageHintSide;
  evidence: string;
}

/** 台阶前留 2 m：不摆桌、不落签到台。 */
export const STEPS_BAND_M = 2;
/** 软地（草/土）边带 3 m：重家具靠里，边带留空。 */
export const SOFT_GROUND_BAND_M = 3;

const KINDS: ImageHintKind[] = ['entrance', 'steps', 'hard-ground', 'soft-ground'];
const SIDES: ImageHintSide[] = [
  'north', 'south', 'east', 'west',
  'north-east', 'north-west', 'south-east', 'south-west', 'center',
];

const SIDE_LABEL: Record<ImageHintSide, string> = {
  north: '北侧', south: '南侧', east: '东侧', west: '西侧',
  'north-east': '东北角', 'north-west': '西北角',
  'south-east': '东南角', 'south-west': '西南角', center: '场地中部',
};

/** 从一张理解结果的 facts 里读附图事实；无/坏形状都当没有，不抛。 */
export function readImageSiteHints(facts: unknown): ImageSiteHint[] {
  const raw = (facts as { siteHints?: unknown } | null | undefined)?.siteHints;
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const hints: ImageSiteHint[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const { kind, side, evidence } = entry as Record<string, unknown>;
    if (!KINDS.includes(kind as ImageHintKind) || !SIDES.includes(side as ImageHintSide)) continue;
    if (typeof evidence !== 'string' || !evidence.trim()) continue;
    const key = `${kind}:${side}`;
    if (seen.has(key)) continue;
    seen.add(key);
    hints.push({ kind: kind as ImageHintKind, side: side as ImageHintSide, evidence: evidence.trim() });
  }
  return hints.slice(0, 8);
}

/** 「图上：入口在北侧、南侧有台阶」——给人看的一句话，也给设计过程留痕。 */
export function describeImageHints(hints: ImageSiteHint[]): string | null {
  if (!hints.length) return null;
  const parts = hints.map(hint =>
    hint.kind === 'entrance'
      ? `入口在${SIDE_LABEL[hint.side]}`
      : `${SIDE_LABEL[hint.side]}${hint.kind === 'steps' ? '有台阶' : hint.kind === 'hard-ground' ? '是硬化地面' : '是草地/泥地'}`,
  );
  return `图上：${parts.join('；')}。尺寸与落点由引擎按边界算。`;
}

/**
 * 台阶/软地所在侧 → 边界内的禁排边带（矩形环）。入口与硬化地面不产生禁排。
 * 斜角方向不落带（bbox 上没有对应的「边」），只保留描述。
 */
export function imageHintBands(hints: ImageSiteHint[], boundary: PlanPoint[]): PlanPoint[][] {
  if (boundary.length < 3) return [];
  const xs = boundary.map(point => point.x);
  const ys = boundary.map(point => point.y);
  const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const bands: PlanPoint[][] = [];
  const seen = new Set<string>();
  for (const hint of hints) {
    const depth = hint.kind === 'steps' ? STEPS_BAND_M : hint.kind === 'soft-ground' ? SOFT_GROUND_BAND_M : 0;
    if (!depth) continue;
    let band: PlanPoint[] | null = null;
    if (hint.side === 'north') band = rect(minX, maxY - depth, maxX, maxY);
    else if (hint.side === 'south') band = rect(minX, minY, maxX, minY + depth);
    else if (hint.side === 'west') band = rect(minX, minY, minX + depth, maxY);
    else if (hint.side === 'east') band = rect(maxX - depth, minY, maxX, maxY);
    if (!band) continue;
    const key = band.map(point => `${point.x.toFixed(2)},${point.y.toFixed(2)}`).join('|');
    if (seen.has(key)) continue;
    seen.add(key);
    bands.push(band);
  }
  return bands;
}

function rect(minX: number, minY: number, maxX: number, maxY: number): PlanPoint[] {
  return [{ x: minX, y: minY }, { x: maxX, y: minY }, { x: maxX, y: maxY }, { x: minX, y: maxY }];
}