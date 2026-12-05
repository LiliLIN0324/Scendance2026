/**
 * 配方公式求值（有界白名单，不用 eval / new Function）。
 *
 * 口径（规格真源 §5 安全边界）：数量公式深度 ≤ 6、节点 ≤ 200、结果必须是 0…1e6 的有限数；
 * 超界抛 `RecipeFormulaError` 并带结构化原因，由 R5 转成「候选异常被拒」的如实回执，
 * 不允许静默截断成 0 或某个默认值。
 */

import type { CapacityExpr, QuantityExpr } from '../types';

export const FORMULA_LIMITS = {
  maxDepth: 6,
  maxNodes: 200,
  maxValue: 1_000_000,
} as const;

export class RecipeFormulaError extends Error {
  readonly code: 'unknown-param' | 'unknown-count' | 'too-deep' | 'too-many-nodes' | 'bad-leaf' | 'bad-op' | 'out-of-range';

  constructor(code: RecipeFormulaError['code'], message: string) {
    super(message);
    this.name = 'RecipeFormulaError';
    this.code = code;
  }
}

export interface FormulaScope {
  /** 活动 / 分区参数，键与 `ParamDef.key` 一致。 */
  params: Record<string, number>;
  /** 分区面积：raw 原始 / core 核心可用 / net 扣掉道路与设施的净可用。 */
  area: { zone: number; core: number; net: number };
  /** 已定的件数（`{ count: key }` 取值来源）。 */
  counts: Record<string, number>;
}

type Node = QuantityExpr;

/** 契约里的运算键（顺序即判定顺序，互斥）。 */
const OPERATORS = ['mul', 'add', 'ceilDiv', 'min', 'max'] as const;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function assertInRange(value: number, at: string): number {
  if (!Number.isFinite(value)) {
    throw new RecipeFormulaError('bad-leaf', `${at} 不是有限数`);
  }
  if (value < 0 || value > FORMULA_LIMITS.maxValue) {
    throw new RecipeFormulaError('out-of-range', `${at} = ${value} 超出 0…${FORMULA_LIMITS.maxValue}`);
  }
  return value;
}

/**
 * 求一个数量公式。
 * 叶子：数字 / `{ param }` / `{ area }` / `{ count }`；节点：mul / add / ceilDiv / min / max。
 */
export function evaluateQuantity(expr: QuantityExpr, scope: FormulaScope): number {
  let nodeCount = 0;

  const walk = (node: Node, depth: number): number => {
    nodeCount += 1;
    if (nodeCount > FORMULA_LIMITS.maxNodes) {
      throw new RecipeFormulaError('too-many-nodes', `公式节点超过 ${FORMULA_LIMITS.maxNodes}`);
    }
    if (depth > FORMULA_LIMITS.maxDepth) {
      throw new RecipeFormulaError('too-deep', `公式深度超过 ${FORMULA_LIMITS.maxDepth}`);
    }

    if (typeof node === 'number') return assertInRange(node, '字面量');

    if (!isPlainObject(node)) throw new RecipeFormulaError('bad-leaf', '公式节点既不是数字也不是对象');

    // 运算节点按契约是「单键 + 二元元组」：{ mul: [a, b] } / { ceilDiv: [a, b] } …
    // 这里按普通对象索引（Record），避免 union 索引的 TS 报错。
    const record = node as Record<string, unknown>;
    for (const op of OPERATORS) {
      if (!(op in record)) continue;
      const rawArgs = record[op];
      if (!Array.isArray(rawArgs) || rawArgs.length !== 2) {
        throw new RecipeFormulaError('bad-op', `${op} 需要恰好两个参数`);
      }
      const args = rawArgs.map((arg) => walk(arg as Node, depth + 1)) as [number, number];
      switch (op) {
        case 'mul':
          return assertInRange(args[0] * args[1], 'mul');
        case 'add':
          return assertInRange(args[0] + args[1], 'add');
        case 'ceilDiv': {
          if (args[1] <= 0) throw new RecipeFormulaError('bad-op', 'ceilDiv 除数必须为正');
          return assertInRange(Math.ceil(args[0] / args[1]), 'ceilDiv');
        }
        case 'min':
          return assertInRange(Math.min(args[0], args[1]), 'min');
        case 'max':
          return assertInRange(Math.max(args[0], args[1]), 'max');
      }
    }

    if ('param' in node) {
      const key = String(node.param);
      const value = scope.params[key];
      if (typeof value !== 'number') throw new RecipeFormulaError('unknown-param', `参数 ${key} 未定义`);
      return assertInRange(value, `param:${key}`);
    }

    if ('area' in node) {
      const key = String(node.area);
      const value = key === 'zone' ? scope.area.zone : key === 'core' ? scope.area.core : key === 'net' ? scope.area.net : NaN;
      if (!Number.isFinite(value)) throw new RecipeFormulaError('bad-leaf', `面积口径 ${key} 不可用`);
      return assertInRange(value, `area:${key}`);
    }

    if ('count' in node) {
      const key = String(node.count);
      const value = scope.counts[key];
      if (typeof value !== 'number') throw new RecipeFormulaError('unknown-count', `件数 ${key} 尚未确定`);
      return assertInRange(value, `count:${key}`);
    }

    throw new RecipeFormulaError('bad-leaf', '无法识别的公式叶子');
  };

  return walk(expr, 0);
}

/** 求一个容量公式：返回容量数值与人读标签（target 一侧）。 */
export function evaluateCapacity(expr: CapacityExpr, scope: FormulaScope): { value: number; label: string } {
  switch (expr.kind) {
    case 'count': {
      const value = scope.counts[expr.role];
      if (typeof value !== 'number') {
        throw new RecipeFormulaError('unknown-count', `容量引用的件数 ${expr.role} 尚未确定`);
      }
      return { value: assertInRange(value, `capacity:${expr.role}`), label: expr.label };
    }
    case 'area-density': {
      if (!(expr.m2PerPerson > 0)) throw new RecipeFormulaError('bad-leaf', '人均面积必须为正');
      return { value: Math.floor(scope.area.net / expr.m2PerPerson), label: expr.label };
    }
    case 'units': {
      const value = scope.counts.units ?? 0;
      return { value: assertInRange(value * expr.perUnit, 'capacity:units'), label: expr.label };
    }
    default:
      throw new RecipeFormulaError('bad-op', `不支持的容量口径 ${String((expr as { kind?: string }).kind)}`);
  }
}

/** 不抛版本：给校验与预览用，失败时带回结构化原因。 */
export function tryEvaluateQuantity(
  expr: QuantityExpr,
  scope: FormulaScope,
): { ok: true; value: number } | { ok: false; code: RecipeFormulaError['code']; message: string } {
  try {
    return { ok: true, value: evaluateQuantity(expr, scope) };
  } catch (error) {
    if (error instanceof RecipeFormulaError) return { ok: false, code: error.code, message: error.message };
    throw error;
  }
}

/** 静态自检用的空作用域：所有 param / count 都当 1，面积当 100 m²，只看结构是否越界。 */
export function probeScope(params: Record<string, number>): FormulaScope {
  return {
    params: { ...params },
    area: { zone: 100, core: 90, net: 70 },
    counts: Object.fromEntries(Object.keys(params).map((key) => [key, 1])),
  };
}
