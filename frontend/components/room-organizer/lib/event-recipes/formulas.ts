/**
 * 白名单数量公式：有界、可序列化、不执行脚本（计划 §5「表达式仅允许白名单公式和有界参数，不使用 eval」）。
 *
 * 公式是数据（QuantityExpr），不是字符串：求值前先查结构与规模，超限直接拒绝；
 * 叶子只认三类来源——分区参数、面积、已排件数；运算只有乘 / 加 / 上取整除 / 取小 / 取大。
 * 参数解析（resolveParams）把配方默认值与实例覆盖合成一份有界取值：覆盖值被夹回声明范围，
 * 不因为导入的个人配方写了越界数字就把布局撑坏。
 */
import type { ParamDef, QuantityExpr } from './types';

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
