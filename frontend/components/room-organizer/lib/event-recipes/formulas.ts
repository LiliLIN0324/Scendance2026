/**
 * 白名单数量公式：有界、可序列化、不执行脚本（计划 §5「表达式仅允许白名单公式和有界参数，不使用 eval」）。
 *
 * 公式是数据（QuantityExpr），不是字符串：求值前先查结构与规模，超限直接拒绝；
 * 叶子只认三类来源——分区参数、面积、已排件数；运算只有乘 / 加 / 上取整除 / 取小 / 取大。
 * 参数解析（resolveParams）把配方默认值与实例覆盖合成一份有界取值：覆盖值被夹回声明范围，
 * 不因为导入的个人配方写了越界数字就把布局撑坏。
 */
import { SPATIAL_PARAMS, type AisleSpec, type ParamDef, type QuantityExpr, type SpatialParamKey, type ZoneRecipeDef } from './types';

/** 公式结构上限：再深就当坏数据拒绝，不给递归留口子。 */
export const QUANTITY_MAX_DEPTH = 6;
export const QUANTITY_MAX_NODES = 40;
/** 单个公式结果上限（件 / 个 / ㎡）：超过它多半是单位写错。 */
export const QUANTITY_MAX_VALUE = 100_000;

export interface QuantityContext {
  /** 已解析的参数取值（默认值 + 实例覆盖）。 */
  params: Record<string, number>;
  areaM2?: { zone?: number; core?: number; net?: number };
  /** 已排单元数与各角色已放件数。 */
  counts?: { units?: number; roles?: Record<string, number> };
}

export class QuantityError extends RangeError {
  constructor(message: string) {
    super(message);
    this.name = 'QuantityError';
  }
}

/** 结构检查：深度、节点数、常数有限且非负。通过返回 true，否则 false（调用方给原因）。 */
export function quantityExprValid(expr: unknown): expr is QuantityExpr {
  let nodes = 0;
  const walk = (node: unknown, depth: number): boolean => {
    if (++nodes > QUANTITY_MAX_NODES || depth > QUANTITY_MAX_DEPTH) return false;
    if (typeof node === 'number') return Number.isFinite(node) && node >= 0 && node <= QUANTITY_MAX_VALUE;
    if (!node || typeof node !== 'object' || Array.isArray(node)) return false;
    const record = node as Record<string, unknown>;
    const keys = Object.keys(record);
    if (keys.length !== 1) return false;
    const key = keys[0]!;
    const value = record[key];
    if (key === 'param') return typeof value === 'string' && /^[a-z][a-z0-9-]{0,40}$/.test(value);
    if (key === 'area') return value === 'zone' || value === 'core' || value === 'net';
    if (key === 'count') return typeof value === 'string' && /^(units|[a-z][a-z0-9-]{0,40})$/.test(value);
    return ['mul', 'add', 'ceilDiv', 'min', 'max'].includes(key)
      && Array.isArray(value) && value.length === 2 && walk(value[0], depth + 1) && walk(value[1], depth + 1);
  };
  return walk(expr, 0);
}

function finite(value: number, label: string): number {
  if (!Number.isFinite(value)) throw new QuantityError(`公式「${label}」算出了非有限值`);
  if (value < 0) throw new QuantityError(`公式「${label}」算出了负数`);
  return value;
}

/** 求值：任何一步超出结构或数值上限都抛 QuantityError，不静默夹成 0 件。 */
export function evalQuantity(expr: QuantityExpr, ctx: QuantityContext): number {
  if (!quantityExprValid(expr)) throw new QuantityError('公式结构不合法（深度 / 节点数 / 字段越界）');
  const walk = (node: QuantityExpr): number => {
    if (typeof node === 'number') return node;
    if ('param' in node) {
      const value = ctx.params[node.param];
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        throw new QuantityError(`公式引用的参数「${node.param}」没有取值`);
      }
      return value;
    }
    if ('area' in node) {
      const value = ctx.areaM2?.[node.area];
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        throw new QuantityError(`公式引用的面积（${node.area}）此刻还不可用`);
      }
      return value;
    }
    if ('count' in node) {
      const value = node.count === 'units' ? ctx.counts?.units : ctx.counts?.roles?.[node.count];
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        throw new QuantityError(`公式引用的件数（${node.count}）此刻还不可用`);
      }
      return value;
    }
    const [rawA, rawB] = Object.values(node)[0] as [QuantityExpr, QuantityExpr];
    const a = walk(rawA);
    const b = walk(rawB);
    if ('mul' in node) return finite(a * b, 'mul');
    if ('add' in node) return finite(a + b, 'add');
    if ('ceilDiv' in node) {
      if (b <= 0) throw new QuantityError('公式除数为 0');
      return Math.ceil(a / b - 1e-9);
    }
    return 'min' in node ? Math.min(a, b) : Math.max(a, b);
  };
  const result = finite(walk(expr), '结果');
  if (result > QUANTITY_MAX_VALUE) throw new QuantityError(`公式结果 ${result} 超过上限 ${QUANTITY_MAX_VALUE}`);
  return result;
}

/** 求值成整数件数：四舍五入到整数；抛错时返回 null（调用方按缺件处理）。 */
export function evalQuantityInt(expr: QuantityExpr, ctx: QuantityContext): number | null {
  try {
    return Math.round(evalQuantity(expr, ctx));
  } catch {
    return null;
  }
}

/**
 * 参数取值：设计默认值打底，实例覆盖夹回声明范围后盖上。
 * 未声明的键一律丢弃——导入的个人配方不能靠多余参数把布局撑坏。
 */
export function resolveParams(defs: readonly ParamDef[], overrides: Record<string, number> = {}): Record<string, number> {
  const result: Record<string, number> = {};
  for (const def of defs) {
    const fallback = clampToRange(def.designDefault, def);
    const override = overrides[def.key];
    result[def.key] = typeof override === 'number' && Number.isFinite(override) ? clampToRange(override, def) : fallback;
  }
  return result;
}

function clampToRange(value: number, def: Pick<ParamDef, 'min' | 'max'>): number {
  if (!Number.isFinite(value)) return def.min;
  return Math.min(def.max, Math.max(def.min, value));
}

/* ------------------------------- 空间参数 ------------------------------- */

/** 配方实际生效的空间参数：声明的参数优先，没声明的取配方自身的值。 */
export interface EffectiveSpatialParams {
  /** 单元横向净距（米）。 */
  gapM: number;
  /** 排/组间净距（米）。 */
  rowGapM: number;
  /** 中央通道（米）；排型不支持中央通道时是 null。 */
  aisleM: number | null;
  /** 分区内部退距（米）。 */
  insetM: number;
}

/**
 * 配方生效的空间参数——唯一一处「参数 → 几何」的换算。
 * 配方没声明某个空间参数时用它自己的缺省值，所以新增可选参数不提供也不会改变既有几何。
 */
export function effectiveSpatialParams(recipe: ZoneRecipeDef, params: Record<string, number>, raw?: Record<string, number>): EffectiveSpatialParams {
  const value = (key: SpatialParamKey, fallback: number): number => {
    const spec = SPATIAL_PARAMS.find(item => item.configKey === key);
    if (!spec) return fallback;
    const declared = recipe.params.find(param => param.key === spec.recipeKey);
    const clamp = (candidate: number): number => (declared
      ? Math.min(declared.max, Math.max(declared.min, candidate))
      : candidate);
    // 绑定里显式写的配方参数 key 优先；再认普通配置那侧的拼法（同一套含义，两个 key 都认）。
    const explicit = raw?.[spec.recipeKey];
    if (typeof explicit === 'number' && Number.isFinite(explicit)) return clamp(explicit);
    const alias = raw?.[spec.configKey];
    if (typeof alias === 'number' && Number.isFinite(alias)) return clamp(alias);
    const resolved = params[spec.recipeKey];
    return typeof resolved === 'number' && Number.isFinite(resolved) ? resolved : fallback;
  };
  const unit = recipe.unit;
  return {
    gapM: value('gapM', unit?.gapM[0] ?? 0),
    rowGapM: value('rowGapM', unit?.gapM[1] ?? 0),
    // 不支持中央通道的排型不假接这个字段。
    aisleM: unit?.aisles ? value('aisleM', unit.aisles.centerWidthM ?? 0) : null,
    insetM: value('insetM', recipe.layout.insetM),
  };
}

/**
 * 生效的通道设置：配方声明了中央通道参数就用它，否则用配方自己的通道。
 * 排型不支持中央通道时返回 undefined——不假接这个字段。
 */
export function effectiveAisles(recipe: ZoneRecipeDef, params: Record<string, number>, raw?: Record<string, number>): AisleSpec | undefined {
  const aisles = recipe.unit?.aisles;
  if (!aisles) return undefined;
  const spatial = effectiveSpatialParams(recipe, params, raw);
  return spatial.aisleM === null ? aisles : { ...aisles, centerWidthM: spatial.aisleM };
}

/** 公式的人话（给回执与属性面板）：「每 4 人一个」「参数：摊位数」。 */
export function describeQuantity(expr: QuantityExpr): string {
  if (typeof expr === 'number') return `${expr}`;
  if ('param' in expr) return `参数：${expr.param}`;
  if ('area' in expr) return `面积（${expr.area === 'zone' ? '分区' : expr.area === 'core' ? '可用' : '净'}）`;
  if ('count' in expr) return expr.count === 'units' ? '单元数' : `件数（${expr.count}）`;
  const [a, b] = Object.values(expr)[0] as [QuantityExpr, QuantityExpr];
  if ('mul' in expr) return `${describeQuantity(a)} × ${describeQuantity(b)}`;
  if ('add' in expr) return `${describeQuantity(a)} + ${describeQuantity(b)}`;
  if ('ceilDiv' in expr) return `⌈${describeQuantity(a)} ÷ ${describeQuantity(b)}⌉`;
  return `${'min' in expr ? '较小值' : '较大值'}（${describeQuantity(a)}, ${describeQuantity(b)}）`;
}
