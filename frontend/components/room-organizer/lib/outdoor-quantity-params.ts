/**
 * 数量需求适配器（C2）：已确认事实 → 引擎参数的唯一入口。
 *
 * 计划：docs/plans/2026-12-05-parametric-layout-closure-plan.md §4.1、§7.2 V01–V04 / V07。
 *
 * 口径：
 * - guests = 人数；exhibitors = 明确的摊位单元目标；seats = 明确的座席目标。
 *   40 位摊主不是 40 个摊位，40 张桌子不是 40 席——分类看物件说法的语义，不看数字本身。
 * - 四种语义分开：「未指定」「明确数量」「按面积排满」「排除该用途」。
 *   配方 count=0 的既有语义是「按面积排满」，所以「不要摊位」绝不折成 count=0。
 * - 只读已确认事实（brief.items / brief.guests）：不新造事实库，也不拿未核对的原话数字覆盖已确认事实。
 * - 本轮增减量已由 lib/outdoor-agent-contract.ts 的 mergeOutdoorFacts 折算过，这里不二次相加。
 * - 排除与数量都留来源：拿不准的不猜，写成需要澄清的缺口或如实记录的事实。
 */
import type {
  QuantityChannel,
  QuantityMode,
  QuantityResolution,
  QuantityZoneExclusion,
  QuantityZoneTarget,
} from './event-recipes/types';

/** 已确认的物件条目（brief.items 的形状；evidence 只是溯源，适配器不解析它）。 */
export interface QuantityBriefItem {
  zone?: string;
  query: string;
  count?: number;
  evidence?: string;
}

export interface QuantityBrief {
  guests?: number;
  zones?: readonly { name: string }[];
  items?: readonly QuantityBriefItem[];
}

export interface QuantityInput {
  brief: QuantityBrief;
  /** 用户原话：只用来认「摆满」这类没有数字的说法与「不要 X」。 */
  message?: string;
}

/** 这条物件说法属于哪一类数量语义。 */
export type QuantityItemClass = 'exhibitors' | 'seats' | 'tables' | 'people' | 'ambiguous' | 'other';

/** 摊位单元：摊位 / 展位 / 展商 / booth / stall。 */
const EXHIBITOR_PATTERN = /摊位|展位|展商|booth|stall/iu;
/** 家具（桌子）：不是席位。 */
const TABLE_PATTERN = /桌|table/iu;
/** 座席：座位 / 席位 / 座席 / 坐席 / 椅 / seat / chair。 */
const SEAT_PATTERN = /座位|席位|座席|坐席|椅|seat|chair/iu;
/** 人（摊主 / 工作人员）：是人数，不是摊位单元，也不是席位。 */
const PEOPLE_PATTERN = /摊主|摊贩|商户|工作人员|员工|服务人员|志愿者|人员|people|staff/iu;
/** 说不清单位的说法：可能是摊位位，也可能是席位。 */
const AMBIGUOUS_PATTERN = /位|单元|位置|个位/u;
/** 光秃秃一个词：同样说不清。 */
const AMBIGUOUS_EXACT = new Set(['摊', '位', '单元', '位置', '个数']);
/** 「摆满」这类没有数字、但明确要求按面积排满的说法。 */
const FILL_AREA_PATTERN = /摆满|排满|铺满|填满|尽量多|尽可能多/gu;

/** 明确排除的说法（「不要签到」「取消摊位」……）。 */
export function parseExclusions(text: string): string[] {
  return [...text.matchAll(/(?:不要|不需要|不设|不设置|取消|去掉|移除)\s*([^，。；、,;\n]{1,20})/gu)]
    .map(match => match[1].replace(/(?:但是|但|然后|再|并且|并).*/u, '').trim())
    .filter(Boolean);
}

/** 一条物件说法的数量语义分类。 */
export function classifyQuantityQuery(query: string): QuantityItemClass {
  const text = query.trim();
  if (!text) return 'other';
  if (EXHIBITOR_PATTERN.test(text)) return 'exhibitors';
  if (TABLE_PATTERN.test(text)) return 'tables';
  if (SEAT_PATTERN.test(text)) return 'seats';
  if (PEOPLE_PATTERN.test(text)) return 'people';
  if (AMBIGUOUS_PATTERN.test(text) || AMBIGUOUS_EXACT.has(text)) return 'ambiguous';
  return 'other';
}

const CHANNELS: readonly QuantityChannel[] = ['exhibitors', 'seats'];

/**
 * 把已确认事实解析成数量需求。
 * 目标数字是这一语义的全场合计（具名分区的目标也计入在内），
 * 具名目标另外单列——引擎先扣具名目标，再把余数分给未指定区。
 */
export function resolveQuantityDemands(input: QuantityInput): QuantityResolution {
  const brief = input.brief;
  const message = input.message ?? '';
  const items = brief.items ?? [];
  const knownZones = new Set((brief.zones ?? []).map(zone => zone.name.trim()).filter(Boolean));
  const notes: string[] = [];
  const gaps: string[] = [];
  const excluded: string[] = [];
  const zoneExclusions: QuantityZoneExclusion[] = [];
  const zoneTargets: QuantityZoneTarget[] = [];
  const totals: Record<QuantityChannel, number> = { exhibitors: 0, seats: 0 };
  const queries: Record<QuantityChannel, Set<string>> = { exhibitors: new Set(), seats: new Set() };
  const zeroKinds = new Set<QuantityChannel>();

  for (const item of items) {
    const query = (item.query ?? '').trim();
    if (!query) continue;
    const count = typeof item.count === 'number' && Number.isFinite(item.count) ? Math.max(0, Math.floor(item.count)) : 0;
    const kind = classifyQuantityQuery(query);
    if (kind === 'tables') {
      notes.push(`「${query}」是家具件数（${count}），不是席位数量，按家具记。`);
      continue;
    }
    if (kind === 'people') {
      notes.push(`「${query}」是人数（${count}），不是摊位单元也不是席位，按人头记。`);
      continue;
    }
    if (kind === 'ambiguous') {
      gaps.push(`「${query}」的 ${count} 个单位不明（摊位位 / 席位 / 家具件数），请明确要哪一种数量。`);
      continue;
    }
    if (kind === 'other') continue;
    queries[kind].add(query);
    if (count === 0) {
      // 「摊位都撤了」= 排除该用途。count=0 在配方里的既有语义是「按面积排满」，不能拿它当排除。
      if (item.zone) zoneExclusions.push({ zone: item.zone, usage: query });
      else if (!excluded.includes(query)) excluded.push(query);
      zeroKinds.add(kind);
      continue;
    }
    totals[kind] += count;
    if (item.zone) {
      if (knownZones.size && !knownZones.has(item.zone.trim())) {
        gaps.push(`「${item.zone}」不在已确认的分区清单里，无法归属数量目标。`);
        continue;
      }
      zoneTargets.push({ zone: item.zone.trim(), kind, count, source: query });
    }
  }

  const fillArea = FILL_AREA_PATTERN.test(message);
  const modes: Record<QuantityChannel, QuantityMode> = { exhibitors: 'unspecified', seats: 'unspecified' };
  for (const kind of CHANNELS) {
    if (totals[kind] > 0) {
      modes[kind] = 'explicit';
      if (queries[kind].size > 1) {
        notes.push(`${kind === 'exhibitors' ? '摊位' : '席位'}目标按 ${[...queries[kind]].join('、')} 合计 ${totals[kind]} 计。`);
      }
      continue;
    }
    if (zeroKinds.has(kind)) {
      modes[kind] = 'excluded';
      continue;
    }
    // 「摆满」：只有原话点名了这一类用途才算数——没说摊位就别动摊位目标。
    if (fillArea) {
      const mentioned = kind === 'exhibitors'
        ? EXHIBITOR_PATTERN.test(message)
        : SEAT_PATTERN.test(message);
      if (mentioned) modes[kind] = 'fill-area';
    }
  }

  return {
    guests: typeof brief.guests === 'number' && Number.isFinite(brief.guests) ? brief.guests : null,
    exhibitors: totals.exhibitors > 0 ? totals.exhibitors : null,
    seats: totals.seats > 0 ? totals.seats : null,
    modes,
    zoneTargets,
    excluded,
    zoneExclusions,
    gaps,
    notes,
  };
}

/** 一个可分配数量目标的分区（引擎按需求列表构造）。 */
export interface QuantityZoneCandidate {
  /** 分区名（与具名目标、用户说的分区名一致）。 */
  name: string;
  /** 这个分区消费哪个数量通道。 */
  kind: QuantityChannel;
  /** 可用面积（㎡）：余数按它分配。 */
  availableM2: number;
  /** 明确的分区目标（没有则交给全场余数分配）。 */
  explicit?: number;
}

export interface QuantityAllocation {
  /** 分区名 → 目标数量。 */
  targets: Map<string, number>;
  /** 需要澄清的缺口。 */
  gaps: string[];
}

/**
 * 全场目标 → 分区目标：先扣具名目标，再把余数按可用面积分给未指定区。
 * - 余数分配是确定性的：面积占比取整后，余下的个数按稳定分区顺序补齐，合计不重不漏；
 * - 具名目标之和大于全场目标时不静默改需求，保留具名目标并给一条澄清缺口。
 */
export function allocateQuantityTargets(
  resolution: QuantityResolution,
  candidates: readonly QuantityZoneCandidate[],
): QuantityAllocation {
  const targets = new Map<string, number>();
  const gaps: string[] = [];
  for (const kind of CHANNELS) {
    const group = candidates.filter(candidate => candidate.kind === kind);
    if (!group.length) continue;
    const whole = kind === 'exhibitors' ? resolution.exhibitors : resolution.seats;
    const named = group.filter(candidate => candidate.explicit !== undefined);
    for (const candidate of named) targets.set(candidate.name, candidate.explicit!);
    if (whole === null) continue;
    const label = kind === 'exhibitors' ? '摊位' : '席位';
    const explicitSum = named.reduce((sum, candidate) => sum + (candidate.explicit ?? 0), 0);
    if (explicitSum > whole) {
      gaps.push(`${label}：明确分区目标合计 ${explicitSum} 大于全场目标 ${whole}，请确认要哪一个。`);
      // 冲突时未指定区不接手：不静默改成按面积排满（那会让总数超过全场目标）。
      for (const candidate of group) if (candidate.explicit === undefined) targets.set(candidate.name, 0);
      continue;
    }
    const remainder = whole - explicitSum;
    const free = group.filter(candidate => candidate.explicit === undefined);
    if (!free.length) {
      if (remainder > 0) gaps.push(`${label}：全场目标 ${whole} 还有 ${remainder} 没有对应分区。`);
      continue;
    }
    const totalArea = free.reduce((sum, candidate) => sum + Math.max(0, candidate.availableM2), 0);
    if (totalArea <= 0) {
      // 没有面积依据就按分区顺序平均分，不猜面积。
      const each = Math.floor(remainder / free.length);
      let rest = remainder - each * free.length;
      free.forEach(candidate => {
        targets.set(candidate.name, each + (rest > 0 ? 1 : 0));
        rest = Math.max(0, rest - 1);
      });
      continue;
    }
    const exact = free.map(candidate => (remainder * Math.max(0, candidate.availableM2)) / totalArea);
    const counts = exact.map(value => Math.floor(value));
    let rest = remainder - counts.reduce((sum, value) => sum + value, 0);
    const order = exact
      .map((value, index) => ({ index, rest: value - counts[index]! }))
      .sort((a, b) => b.rest - a.rest || a.index - b.index);
    for (let step = 0; step < rest; step += 1) {
      const pick = order[step % order.length]!;
      counts[pick.index] = (counts[pick.index] ?? 0) + 1;
    }
    free.forEach((candidate, index) => targets.set(candidate.name, counts[index] ?? 0));
  }
  return { targets, gaps };
}
