/**
 * 场地事实（2026-12-01 用户指令「道路需要第一时间进入场地，包括建筑的信息，
 * 然后再在这个里面做分区，做设计」）。
 *
 * 现状：地图层早就拿到了建筑足迹与道路折线，但只有 `placeableDomain()` 扣了道路走廊，
 * 而它是死接口；婚礼布局与分区两条路径各自从边界起算，道路从来没进过禁区，
 * 于是分区与座椅可以压在车行道上（实测 3D 视图压路）。
 *
 * 这一层把「场地有什么」收成一个口径：建筑足迹 + 道路走廊（按宽度缓冲）+ 闭合水面，
 * 合成 blocked 环集合，分区、物件、婚礼布局都只在这个集合之外落位。
 * 只做几何口径统一，不改米制基线（scan-placement / furniture-builders 不碰）。
 */
import { outdoorCorridorStrips } from './outdoor-event-logic';
import type { PlanPoint, PlanRoute, SitePlanData } from '../../../../supabase/functions/_shared/site-plan';

/** 场地既有道路在 plan.routes 里的名字前缀：用于「避让」与「活动流线」分开，不与婚礼·/主要路线混算。 */
export const SITE_ROAD_PREFIX = '场地道路 · ';

export const isSiteRoadRoute = (route: { name?: string | null }): boolean =>
  (route.name ?? '').startsWith(SITE_ROAD_PREFIX);

/** 道路走廊默认宽度（米）：与 plan 路线 widthM 缺省、outdoor-placeable-domain 的走廊默认一致。 */
export const ROAD_CORRIDOR_WIDTH_M = 3;

/** 场地事实的来源：真实地图上下文的内层对象，或同形状的测试替身。 */
export interface SiteFactsSource {
  buildingAreas?(): PlanPoint[][];
  roadLines?(): Array<{ points: PlanPoint[]; widthM?: number; name?: string; id?: string }>;
  water?(): Array<{ points: PlanPoint[]; closed?: boolean }>;
}

export interface SiteFacts {
  /** 建筑足迹（plan.buildings 优先，再补地图里多出来的）。 */
  buildings: PlanPoint[][];
  /** 道路中心线（未缓冲）。 */
  roads: PlanPoint[][];
  /** 道路路线对象（写进 plan.routes，作场地既有道路）：分区/物件把它的走廊当禁区。 */
  roadRoutes: PlanRoute[];
  /** 道路按宽度缓冲后的走廊环。 */
  corridors: PlanPoint[][];
  /** 闭合水面（线状水道不当作面禁区，由调用方按岸线口径处理）。 */
  water: PlanPoint[][];
  roadWidthM: number;
  /** 分区与物件的禁区合集：建筑 + 道路走廊 + 水面。 */
  blocked: PlanPoint[][];
  /** 本轮确实没取到的类别；有值就要在结果里如实说。 */
  missing: Array<'buildings' | 'roads' | 'water'>;
}

const isFiniteRing = (ring: readonly PlanPoint[] | undefined): ring is PlanPoint[] =>
  Array.isArray(ring) && ring.length >= 3 && ring.every(point => Number.isFinite(point.x) && Number.isFinite(point.y));

const sameRing = (a: readonly PlanPoint[], b: readonly PlanPoint[]): boolean =>
  a.length === b.length && a.every((point, index) => point.x === b[index]!.x && point.y === b[index]!.y);

/** 读场地事实：只读现有数据，取不到就记进 missing，不拿底图像素冒充。 */
export function readSiteFacts(input: {
  plan: SitePlanData;
  map?: SiteFactsSource | null;
  roadWidthM?: number;
}): SiteFacts {
  const roadWidthM = input.roadWidthM && input.roadWidthM > 0 ? input.roadWidthM : ROAD_CORRIDOR_WIDTH_M;
  const map = input.map ?? null;
  const safe = <T,>(read: () => T[] | undefined): T[] => {
    try {
      const value = read();
      return Array.isArray(value) ? value : [];
    } catch {
      return [];
    }
  };

  const fromPlan = (input.plan.buildings ?? []).map(building => building.points).filter(isFiniteRing);
  const fromMap = safe(() => map?.buildingAreas?.()).filter(isFiniteRing);
  // 建筑以 plan 为准（已落盘的场地真值），再补地图里 plan 没有的那几栋。
  const buildings = [...fromPlan];
  for (const ring of fromMap) if (!buildings.some(known => sameRing(known, ring))) buildings.push(ring);

  const roadEntries = safe(() => map?.roadLines?.())
    .filter(line => Array.isArray(line.points) && line.points.length >= 2 && line.points.every(point => Number.isFinite(point.x) && Number.isFinite(point.y)));
  const roads = roadEntries.map(line => line.points);
  const corridors = roads.flatMap(points => outdoorCorridorStrips(points, roadWidthM));
  // 道路在画布上就是路线（plan.routes），不是另开图层：名字带前缀，才能在「避让」与「活动流线」两件事上分开。
  const roadRoutes: PlanRoute[] = roadEntries.map((line, index) => ({
    id: crypto.randomUUID(),
    kind: 'vehicle',
    carrier: 'mixed',
    name: `${SITE_ROAD_PREFIX}${(line.name || '未命名').slice(0, 24)} · ${index + 1}`.slice(0, 60),
    points: line.points.map(point => ({ ...point })),
    widthM: roadWidthM,
    oneWay: false,
    notes: `地图道路折线：作为场地既有道路的避让参照，宽度按 ${roadWidthM} m 计；是否为车行道、能否借用未逐条核对。`,
  }));

  const water = safe(() => map?.water?.())
    .filter(feature => feature.closed !== false)
    .map(feature => feature.points)
    .filter(isFiniteRing);

  const missing: SiteFacts['missing'] = [];
  if (!buildings.length) missing.push('buildings');
  if (!roads.length) missing.push('roads');
  if (!water.length) missing.push('water');

  return {
    buildings,
    roads,
    roadRoutes,
    corridors,
    water,
    roadWidthM,
    blocked: [...buildings, ...corridors, ...water],
    missing,
  };
}

/**
 * 一句话场地口径。有事实就报事实（分区与物件已排在这些之外），
 * 没取到就点名缺哪类、哪句没核对——不写成「仅供参考」这类免责小字。
 */
export function describeSiteFacts(facts: SiteFacts): string {
  const known: string[] = [];
  if (facts.buildings.length) known.push(`建筑 ${facts.buildings.length} 处`);
  if (facts.roads.length) known.push(`场内道路 ${facts.roads.length} 条（按 ${facts.roadWidthM} m 宽计）`);
  if (facts.water.length) known.push(`水面 ${facts.water.length} 处`);
  if (!known.length) {
    return '本轮未取得建筑与道路线：分区与物件按空白场地排，压路/压建筑未核对。';
  }
  const tail: string[] = [];
  if (!facts.roads.length) tail.push('道路线未取得，压路未核对');
  if (!facts.buildings.length) tail.push('建筑足迹未取得，压建筑未核对');
  return `场地：${known.join('、')}，已列为禁区，分区与物件排在这些之外${tail.length ? `；${tail.join('；')}` : ''}。`;
}