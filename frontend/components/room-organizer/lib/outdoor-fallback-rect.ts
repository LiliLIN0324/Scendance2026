/**
 * B4 兜底候选矩形（#37）：场地轮廓 / 草坪面取不到时，按给定人数 × 人均占地
 * 经验区间，估一块候选矩形（米制 ENU，与画布同基准）。
 *
 * 口径硬规则（台账 #29 B、文案纪律 §九）：
 * - 只按给定人数估占地，**不反推法定容纳人数、不出消防/容纳结论**；
 * - 候选矩形是估算占位，**不当场地红线**，现场核对后再定；
 * - 人均区间为经验规划假设，非实测、非法规口径；与 `site-plan-conflicts.ts`
 *   的站立观演 1.0 ㎡/人规划假设同档（该处估算结果标「待核实」）。
 */

export type FallbackUsage = 'standing' | 'seated' | 'market';

export interface FallbackDensity {
  /** 低档人均占地（㎡/人）。 */
  low: number;
  /** 高档人均占地（㎡/人）。 */
  high: number;
  /** 中文用途标签。 */
  label: string;
}

const DENSITY_PRESETS: Record<FallbackUsage, FallbackDensity> = {
  // 对齐 PLAN_AUDIENCE_AREA_PER_PERSON_M2=1.0 的站立观演假设，上留宽松。
  standing: { low: 1.0, high: 1.5, label: '站立观演/集会' },
  seated: { low: 1.5, high: 2.5, label: '带座椅观众席（含通道）' },
  market: { low: 2.0, high: 3.0, label: '市集/展览展位（含通道）' },
};

/** 人均占地合理上下界（㎡/人）；越界视为坏输入，回落到预设档位。 */
const DENSITY_MIN = 0.1;
const DENSITY_MAX = 20;
/** 宽/深比合理区间，避免算出极端长条。 */
const ASPECT_MIN = 0.2;
const ASPECT_MAX = 5;

export interface FallbackRectOptions {
  usage?: FallbackUsage;
  /** 自定义人均占地（覆盖预设）；须落在合理区间且 low ≤ high。 */
  density?: { low: number; high: number };
  /** 矩形宽/深比，默认 1.5（观众席常见横长）。 */
  aspect?: number;
}

export interface FallbackRect {
  guests: number;
  density: FallbackDensity;
  areaM2: { low: number; high: number; mid: number };
  rect: { widthM: number; depthM: number };
  /** 一行依据与估算声明，供面板/卡片原样展示。 */
  basis: string;
  estimate: true;
}

function isValidDensity(d: { low: number; high: number } | undefined): d is { low: number; high: number } {
  if (!d) return false;
  const { low, high } = d;
  return Number.isFinite(low) && Number.isFinite(high)
    && low >= DENSITY_MIN && high <= DENSITY_MAX && low <= high;
}

function roundHalf(value: number): number {
  return Math.round(value * 2) / 2;
}

/** 按中位面积与宽深比出矩形；宽 ≥ 深，边长取整到 0.5 m。 */
function rectFromArea(areaMid: number, aspect: number): { widthM: number; depthM: number } {
  const depth = Math.sqrt(areaMid / aspect);
  const width = depth * aspect;
  return {
    widthM: roundHalf(Math.max(width, depth)),
    depthM: roundHalf(Math.min(width, depth)),
  };
}

/**
 * 估算兜底候选矩形。人数不是正整数（0 / 负数 / 小数 / NaN / 超上限）时返回 null，
 * 不凭空出一块地。
 */
export function estimateFallbackRect(
  guests: number,
  options: FallbackRectOptions = {},
): FallbackRect | null {
  if (!Number.isInteger(guests) || guests < 1 || guests > 100_000) return null;

  const preset = DENSITY_PRESETS[options.usage ?? 'standing'] ?? DENSITY_PRESETS.standing;
  const density: FallbackDensity = isValidDensity(options.density)
    ? { low: options.density.low, high: options.density.high, label: preset.label }
    : preset;

  const aspect = Number.isFinite(options.aspect ?? NaN) && options.aspect! >= ASPECT_MIN && options.aspect! <= ASPECT_MAX
    ? options.aspect!
    : 1.5;

  const lowArea = guests * density.low;
  const highArea = guests * density.high;
  const midArea = guests * ((density.low + density.high) / 2);
  const rect = rectFromArea(midArea, aspect);

  const basis = `按 ${guests} 人 × ${density.low}–${density.high} ㎡/人（${density.label}）估算，候选约 ${rect.widthM}×${rect.depthM} m（约 ${Math.round(midArea)} ㎡）。经验估算，非场地红线、非法定容纳人数，现场核对。`;

  return {
    guests,
    density,
    areaM2: {
      low: Math.round(lowArea),
      high: Math.round(highArea),
      mid: Math.round(midArea),
    },
    rect,
    basis,
    estimate: true,
  };
}
