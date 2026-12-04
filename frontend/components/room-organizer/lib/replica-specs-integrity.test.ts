/**
 * 复刻规格表自洽护栏（2026-12-05 第十八批）。
 *
 * 为什么补：`replica-cases.test.ts` 已经把**展开后的方案**钉得很死（过 schema、boundary 包住一切、
 * zoneId 不悬空、模板可解析、汉化标签、旋转口径）。但它管不到**规格表本身**的三类静默问题——
 * 这 10 个文件是生成文件（`tools/cn-cases/build-cn-replica-specs.mjs` 等），生成器一改就可能带进：
 *
 * 1. **静默丢件**：`row` 的 `count: 0`、`grid` 的 `cols*rows = 0`、`scatter` 的 `at: []` 都会让
 *    `expandReplicaSpec` 展开出**零个实例**且不报错——案子里那批设施直接消失，没人知道。
 * 2. **静默叠件**：`row` 的 `dx`/`dy` 都缺或都为 0、`grid` 的 `dx`（或 `dy`）为 0 时，实例全部落在
 *    同一点（展开用 `p.dx ?? 0`），画出来是一坨重叠，尺寸与数量却都「对」。
 * 3. **静默漏案**：规格文件里新增了导出却忘了登记进 `replica-cases.ts` 的 `SPECS` 数组，
 *    那个案子就不会出现在案例库里；跨国内/海外两个库的 slug 撞车也会让 id 查找串台。
 *
 * 另外钉住：所有数字必须是有限值（NaN/Infinity 进坐标会一路污染到画布）、锚点在合法经纬度范围、
 * 分区形状合法、zoneIndex / startNode 不越界、设施占地为正、路线至少两个顶点、
 * refLink 为空或是 http(s)、官网侧平面与描图依据自洽。
 *
 * 每个检查器都配一条「坏规格必须被打出来」的探针（见文件末），护栏本身不会空转。
 */
import { describe, expect, it } from 'vitest';
import { ALL_REPLICA_CASES } from './replica-cases';
import { REPLICA_FACILITY_SIZES, type ReplicaCaseSpec } from './replica-kit';
import * as cn from './replica-specs-cn';
import * as festivals1 from './replica-specs-festivals-1';
import * as festivals2 from './replica-specs-festivals-2';
import * as festivals3 from './replica-specs-festivals-3';
import * as gov1 from './replica-specs-gov-1';
import * as gov2 from './replica-specs-gov-2';
import * as gov3 from './replica-specs-gov-3';
import * as markets from './replica-specs-markets-education';
import * as roadVenue from './replica-specs-road-venue';
import * as rodeo from './replica-specs-rodeo';

const SPEC_MODULES: Record<string, Record<string, unknown>> = {
  'replica-specs-cn': cn,
  'replica-specs-festivals-1': festivals1,
  'replica-specs-festivals-2': festivals2,
  'replica-specs-festivals-3': festivals3,
  'replica-specs-gov-1': gov1,
  'replica-specs-gov-2': gov2,
  'replica-specs-gov-3': gov3,
  'replica-specs-markets-education': markets,
  'replica-specs-road-venue': roadVenue,
  'replica-specs-rodeo': rodeo,
};

type Entry = { module: string; spec: ReplicaCaseSpec };

function isSpec(value: unknown): value is ReplicaCaseSpec {
  return typeof value === 'object' && value !== null && typeof (value as { slug?: unknown }).slug === 'string';
}

/** 每个规格文件导出的每个案子（数组导出如 CN_SPECS 逐项展开）。 */
const ALL_SPECS: Entry[] = Object.entries(SPEC_MODULES).flatMap(([module, exported]) =>
  Object.values(exported).flatMap(value => {
    const list = Array.isArray(value) ? value : [value];
    return list.filter(isSpec).map(spec => ({ module, spec }));
  }),
);

const label = (entry: Entry): string => `${entry.module}:${entry.spec.slug}`;

/** 深度遍历，收集所有非有限数字的路径。 */
function nonFinitePaths(value: unknown, path: string, out: string[]): void {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) out.push(`${path}=${value}`);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => nonFinitePaths(item, `${path}[${index}]`, out));
    return;
  }
  if (typeof value === 'object' && value !== null) {
    for (const [key, child] of Object.entries(value)) nonFinitePaths(child, `${path}.${key}`, out);
  }
}

function instanceCountOf(facility: ReplicaCaseSpec['facilities'][number]): number {
  const p = facility.placement;
  if (p.kind === 'single') return 1;
  if (p.kind === 'row') return p.count;
  if (p.kind === 'grid') return p.cols * p.rows;
  return p.at.length;
}

const finiteProblems = (entry: Entry): string[] => {
  const out: string[] = [];
  nonFinitePaths(entry.spec, label(entry), out);
  return out;
};

const anchorProblems = (entry: Entry): string[] => {
  const { lng, lat } = entry.spec.anchor;
  return lng < -180 || lng > 180 || lat < -90 || lat > 90 ? [`${label(entry)} 锚点越界 (${lng},${lat})`] : [];
};

const zoneProblems = (entry: Entry): string[] => {
  const problems: string[] = [];
  const { module, spec } = entry;
  spec.zones.forEach((zone, index) => {
    const where = `${module}:${spec.slug} zone#${index}(${zone.name})`;
    const shapes = [zone.rect, zone.polygon, zone.circle].filter(Boolean).length;
    if (shapes === 0) problems.push(`${where} 缺 rect/polygon/circle`);
    if (zone.polygon && zone.polygon.length < 3) problems.push(`${where} polygon 只有 ${zone.polygon.length} 个顶点`);
    if (zone.rect && (zone.rect.w <= 0 || zone.rect.h <= 0)) problems.push(`${where} rect 宽高必须为正`);
    if (zone.circle && zone.circle.r <= 0) problems.push(`${where} circle 半径必须为正`);
  });
  return problems;
};

const instanceProblems = (entry: Entry): string[] => {
  const problems: string[] = [];
  const { module, spec } = entry;
  spec.facilities.forEach((facility, index) => {
    const count = instanceCountOf(facility);
    if (!Number.isInteger(count) || count < 1) {
      problems.push(`${module}:${spec.slug} facility#${index}(${facility.name}) 展开出 ${count} 个实例`);
    }
  });
  return problems;
};

const collapseProblems = (entry: Entry): string[] => {
  const problems: string[] = [];
  const { module, spec } = entry;
  spec.facilities.forEach((facility, index) => {
    const where = `${module}:${spec.slug} facility#${index}(${facility.name})`;
    const p = facility.placement;
    if (p.kind === 'row' && p.count > 1 && (p.dx ?? 0) === 0 && (p.dy ?? 0) === 0) {
      problems.push(`${where} row 的 dx/dy 都为 0，${p.count} 个实例会重叠`);
    }
    if (p.kind === 'grid') {
      if (p.cols > 1 && (p.dx ?? 0) === 0) problems.push(`${where} grid 的 dx 为 0，${p.cols} 列会重叠`);
      if (p.rows > 1 && (p.dy ?? 0) === 0) problems.push(`${where} grid 的 dy 为 0，${p.rows} 行会重叠`);
    }
  });
  return problems;
};

const sizeProblems = (entry: Entry): string[] => {
  const problems: string[] = [];
  const { module, spec } = entry;
  spec.facilities.forEach((facility, index) => {
    const where = `${module}:${spec.slug} facility#${index}(${facility.name})`;
    if (facility.size) {
      if (facility.size.width <= 0 || facility.size.depth <= 0) problems.push(`${where} size 必须为正`);
      return;
    }
    if (!REPLICA_FACILITY_SIZES[facility.templateId]) problems.push(`${where} 模板 ${facility.templateId} 没有默认占地也没给 size`);
  });
  return problems;
};

const indexProblems = (entry: Entry): string[] => {
  const problems: string[] = [];
  const { module, spec } = entry;
  spec.facilities.forEach((facility, index) => {
    if (facility.zoneIndex != null && (facility.zoneIndex < 0 || facility.zoneIndex >= spec.zones.length)) {
      problems.push(`${module}:${spec.slug} facility#${index}(${facility.name}) zoneIndex=${facility.zoneIndex} 越界（共 ${spec.zones.length} 个分区）`);
    }
  });
  spec.routes.forEach((route, index) => {
    if (route.startNode != null && (route.startNode < 0 || route.startNode >= spec.nodes.length)) {
      problems.push(`${module}:${spec.slug} route#${index}(${route.name}) startNode=${route.startNode} 越界（共 ${spec.nodes.length} 个节点）`);
    }
  });
  return problems;
};

const routeProblems = (entry: Entry): string[] => {
  const problems: string[] = [];
  const { module, spec } = entry;
  spec.routes.forEach((route, index) => {
    const where = `${module}:${spec.slug} route#${index}(${route.name})`;
    if (route.points.length < 2) problems.push(`${where} 只有 ${route.points.length} 个顶点`);
    if (route.widthM != null && route.widthM <= 0) problems.push(`${where} widthM=${route.widthM} 必须为正`);
  });
  return problems;
};

const refLinkProblems = (entry: Entry): string[] =>
  entry.spec.refLink !== '' && !/^https?:\/\/\S+$/.test(entry.spec.refLink) ? [`${label(entry)} refLink 不是 http(s)：${entry.spec.refLink}`] : [];

const officialPlanProblems = (entry: Entry): string[] => {
  const problems: string[] = [];
  const { module, spec } = entry;
  if (!spec.officialPlan) return problems;
  const where = `${module}:${spec.slug}`;
  spec.officialPlan.areas.forEach((area, index) => {
    if (!area.name.trim()) problems.push(`${where} area#${index} 没有名字`);
    if (area.polygon.length < 3) problems.push(`${where} area#${index}(${area.name}) polygon 只有 ${area.polygon.length} 个顶点`);
  });
  spec.officialPlan.seeds.forEach((seed, index) => {
    if (!seed.name.trim()) problems.push(`${where} seed#${index} 没有名字`);
    if (seed.points.length < 1) problems.push(`${where} seed#${index}(${seed.name}) 没有点`);
  });
  return problems;
};

const registrationProblems = (entry: Entry): string[] => {
  const problems: string[] = [];
  const registration = entry.spec.sourceRegistration;
  if (!registration) return problems;
  const where = label(entry);
  if (registration.metersPerPixel <= 0) problems.push(`${where} metersPerPixel=${registration.metersPerPixel} 必须为正`);
  if (registration.fitRmseM < 0) problems.push(`${where} fitRmseM=${registration.fitRmseM} 不能为负`);
  if (registration.controlPoints.length < 3) problems.push(`${where} 对应点只有 ${registration.controlPoints.length} 个`);
  if (registration.matchedPointCount < registration.controlPoints.length) {
    problems.push(`${where} matchedPointCount=${registration.matchedPointCount} 少于对应点 ${registration.controlPoints.length} 个`);
  }
  return problems;
};

const CHECKERS = {
  finite: finiteProblems,
  anchor: anchorProblems,
  zone: zoneProblems,
  instances: instanceProblems,
  collapse: collapseProblems,
  size: sizeProblems,
  index: indexProblems,
  route: routeProblems,
  refLink: refLinkProblems,
  officialPlan: officialPlanProblems,
  registration: registrationProblems,
};

describe('复刻规格表与汇总清单一致', () => {
  it('十个规格文件都有案子导出', () => {
    for (const [module, exported] of Object.entries(SPEC_MODULES)) {
      const count = Object.values(exported).flatMap(value => (Array.isArray(value) ? value : [value])).filter(isSpec).length;
      expect(count, `${module} 没有导出任何规格`).toBeGreaterThan(0);
    }
  });

  it('规格文件里的每个导出都进了汇总清单（漏登记的案子不会静默消失）', () => {
    const ids = new Set(ALL_REPLICA_CASES.map(replica => replica.id));
    const missing = ALL_SPECS.filter(entry => !ids.has(entry.spec.slug)).map(label);
    expect(missing).toEqual([]);
  });

  it('汇总清单里没有规格文件之外的幽灵案，且 slug 跨国内/海外全局唯一', () => {
    const specSlugs = new Set(ALL_SPECS.map(entry => entry.spec.slug));
    const ghosts = ALL_REPLICA_CASES.filter(replica => !specSlugs.has(replica.id)).map(replica => replica.id);
    expect(ghosts).toEqual([]);
    const duplicated = ALL_SPECS.map(entry => entry.spec.slug).filter((slug, index, all) => all.indexOf(slug) !== index);
    expect(duplicated).toEqual([]);
    expect(ALL_SPECS.length).toBe(ALL_REPLICA_CASES.length);
  });
});

describe('复刻规格表自洽', () => {
  it('所有数字都是有限值（NaN/Infinity 会一路污染到画布）', () => {
    expect(ALL_SPECS.flatMap(finiteProblems)).toEqual([]);
  });

  it('锚点在合法经纬度范围', () => {
    expect(ALL_SPECS.flatMap(anchorProblems)).toEqual([]);
  });

  it('每个分区至少给一种形状，且形状本身合法', () => {
    expect(ALL_SPECS.flatMap(zoneProblems)).toEqual([]);
  });

  it('每个设施至少展开出一个实例（零实例会让那批设施静默消失）', () => {
    expect(ALL_SPECS.flatMap(instanceProblems)).toEqual([]);
  });

  it('阵列步距不会把多个实例叠在同一点', () => {
    expect(ALL_SPECS.flatMap(collapseProblems)).toEqual([]);
  });

  it('设施占地为正，且要么有默认占地要么显式给 size', () => {
    expect(ALL_SPECS.flatMap(sizeProblems)).toEqual([]);
  });

  it('设施 zoneIndex 与路线 startNode 都指向存在的下标', () => {
    expect(ALL_SPECS.flatMap(indexProblems)).toEqual([]);
  });

  it('路线至少两个顶点，宽度为正', () => {
    expect(ALL_SPECS.flatMap(routeProblems)).toEqual([]);
  });

  it('refLink 为空或是 http(s) 链接', () => {
    expect(ALL_SPECS.flatMap(refLinkProblems)).toEqual([]);
  });

  it('官网侧平面（国内案）的轮廓与拟设点合法', () => {
    expect(ALL_SPECS.flatMap(officialPlanProblems)).toEqual([]);
  });

  it('描图依据（sourceRegistration）自洽', () => {
    expect(ALL_SPECS.flatMap(registrationProblems)).toEqual([]);
  });
});

/** 合法探针规格：全部检查器都应放行。 */
const BASE: ReplicaCaseSpec = {
  slug: 'probe',
  title: 'probe',
  category: 'Festivals',
  region: 'Europe',
  refImage: '',
  refLink: '',
  anchor: { lng: 0, lat: 0 },
  zones: [{ name: 'z', semantic: 'reserved', color: '#000000', rect: { cx: 0, cy: 0, w: 10, h: 10 } }],
  facilities: [{ templateId: 'oneplan:scale:tent', name: 'f', placement: { kind: 'single', x: 0, y: 0 } }],
  routes: [{ name: 'r', kind: 'pedestrian', points: [[0, 0], [10, 10]] }],
  nodes: [{ name: 'n', kind: 'entry', x: 0, y: 0 }],
  officialPlan: {
    caption: 'probe',
    areas: [{ name: 'a', polygon: [[0, 0], [10, 0], [10, 10]] }],
    seeds: [{ name: 's', kind: 'area', points: [[1, 1]] }],
  },
  sourceRegistration: {
    imageAnchorPx: [0, 0],
    metersPerPixel: 0.1,
    geometryRotationDeg: 0,
    method: 'image-correspondences',
    matchedPointCount: 3,
    fitRmseM: 0.4,
    controlPoints: [
      { imagePx: [0, 0], lng: 0, lat: 0, residualM: 0.1 },
      { imagePx: [10, 0], lng: 0.001, lat: 0, residualM: 0.1 },
      { imagePx: [0, 10], lng: 0, lat: 0.001, residualM: 0.1 },
    ],
  },
};

const DEFECTS: { name: string; checker: keyof typeof CHECKERS; mutate: (spec: ReplicaCaseSpec) => ReplicaCaseSpec }[] = [
  { name: '坐标里混进 NaN', checker: 'finite', mutate: spec => ({ ...spec, anchor: { lng: Number.NaN, lat: 0 } }) },
  { name: '锚点纬度越界', checker: 'anchor', mutate: spec => ({ ...spec, anchor: { lng: 0, lat: 95 } }) },
  { name: '分区没给形状', checker: 'zone', mutate: spec => ({ ...spec, zones: [{ name: 'z', semantic: 'reserved', color: '#000000' }] }) },
  { name: '分区多边形只有两个顶点', checker: 'zone', mutate: spec => ({ ...spec, zones: [{ name: 'z', semantic: 'reserved', color: '#000000', polygon: [[0, 0], [1, 1]] }] }) },
  { name: 'row 数量为 0（设施静默消失）', checker: 'instances', mutate: spec => ({ ...spec, facilities: [{ templateId: 'oneplan:scale:tent', name: 'f', placement: { kind: 'row', x: 0, y: 0, count: 0, dx: 3 } }] }) },
  { name: 'scatter 点位为空', checker: 'instances', mutate: spec => ({ ...spec, facilities: [{ templateId: 'oneplan:scale:tent', name: 'f', placement: { kind: 'scatter', at: [] } }] }) },
  { name: 'row 没给步距（实例全叠一起）', checker: 'collapse', mutate: spec => ({ ...spec, facilities: [{ templateId: 'oneplan:scale:tent', name: 'f', placement: { kind: 'row', x: 0, y: 0, count: 4 } }] }) },
  { name: 'grid 列步距为 0', checker: 'collapse', mutate: spec => ({ ...spec, facilities: [{ templateId: 'oneplan:scale:tent', name: 'f', placement: { kind: 'grid', x: 0, y: 0, cols: 3, rows: 1, dx: 0, dy: 5 } }] }) },
  { name: '模板没有默认占地也没给 size', checker: 'size', mutate: spec => ({ ...spec, facilities: [{ templateId: 'oneplan:scale:not-a-real-template', name: 'f', placement: { kind: 'single', x: 0, y: 0 } }] }) },
  { name: '显式占地宽度为 0', checker: 'size', mutate: spec => ({ ...spec, facilities: [{ templateId: 'oneplan:scale:tent', name: 'f', placement: { kind: 'single', x: 0, y: 0 }, size: { width: 0, depth: 3 } }] }) },
  { name: 'zoneIndex 指向不存在的分区', checker: 'index', mutate: spec => ({ ...spec, facilities: [{ templateId: 'oneplan:scale:tent', name: 'f', placement: { kind: 'single', x: 0, y: 0 }, zoneIndex: 5 }] }) },
  { name: 'startNode 指向不存在的节点', checker: 'index', mutate: spec => ({ ...spec, routes: [{ name: 'r', kind: 'pedestrian', points: [[0, 0], [1, 1]], startNode: 3 }] }) },
  { name: '路线只有一个顶点', checker: 'route', mutate: spec => ({ ...spec, routes: [{ name: 'r', kind: 'pedestrian', points: [[0, 0]] }] }) },
  { name: '路线宽度为 0', checker: 'route', mutate: spec => ({ ...spec, routes: [{ name: 'r', kind: 'pedestrian', points: [[0, 0], [1, 1]], widthM: 0 }] }) },
  { name: 'refLink 不是 http(s)', checker: 'refLink', mutate: spec => ({ ...spec, refLink: 'oneplan.com/case' }) },
  { name: '官网轮廓只有两个顶点', checker: 'officialPlan', mutate: spec => ({ ...spec, officialPlan: { caption: 'x', areas: [{ name: 'a', polygon: [[0, 0], [1, 1]] }], seeds: [] } }) },
  { name: '描图依据米/像素为 0', checker: 'registration', mutate: spec => ({ ...spec, sourceRegistration: { ...spec.sourceRegistration!, metersPerPixel: 0 } }) },
  { name: '描图依据匹配点数少于对应点', checker: 'registration', mutate: spec => ({ ...spec, sourceRegistration: { ...spec.sourceRegistration!, matchedPointCount: 1 } }) },
];

describe('护栏自己有牙（坏规格必须被打出来）', () => {
  it('合法探针规格不触发任何检查器（不误报）', () => {
    for (const [name, check] of Object.entries(CHECKERS)) {
      expect(check({ module: 'probe', spec: BASE }), name).toEqual([]);
    }
  });

  it.each(DEFECTS)('坏规格会被抓出：$name', ({ checker, mutate }) => {
    const problems = CHECKERS[checker]({ module: 'probe', spec: mutate(BASE) });
    expect(problems.length, `${checker} 放过了坏规格`).toBeGreaterThan(0);
  });
});
