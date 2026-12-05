/**
 * 活动支持状态矩阵（R7）：官网 15 类逐一真跑一遍生成器，把正例与不足例的实际结果记下来。
 *
 * 计划 §6.2 要求「逐项记录已列目录 / 配方已编写 / 生成已实现 / 本地已验 / 真实场景已验」，
 * §15 A22 要求「15 类逐一正例和不足例，必需项和缺口可查，未实现保持未支持」。
 *
 * 口径（前四列由实跑结果决定，第五列只由人给的现场证据决定）：
 * - 已列目录：官网名单里有（`OFFICIAL_ACTIVITY_IDS`）。
 * - 配方已编写：有活动配方，且它引用的每个分区配方都在注册表里。
 * - 生成已实现：正例真的落下了实体——件数 > 0、身份不重、每件都有真实目录出处。
 * - 本地已验：正例与不足例都跑过，断言成立（见 activity-acceptance.test.ts）。
 * - 真实场景已验：本地测试绿不等于现场核对过，本模块一律记「未验」，不拿生成结果冒充。
 *
 * 每个分区核五件事：实际组件、容量、内部通路、外部连接、缺件情况。
 */

import { sitePlanDataSchema, type SitePlanData } from '../../../../../supabase/functions/_shared/site-plan';
import { outdoorCorridorStrips } from '../outdoor-event-logic';
import { createStarterOutdoorPlan } from '../outdoor-project-store';
import { planRingsOverlap } from '../site-plan-editing';
import { activityById, OFFICIAL_ACTIVITY_IDS } from './activities';
import { buildEventLayout } from './event-layout';
import { activitySupport, zoneRecipeById, type ActivitySupport } from './registry';
import type { EventLayoutReport, ZoneCompletion, ZoneRecipeDef, ZoneShape } from './types';

/** 场地规格：只描述形状与入口依据，不带活动需求。 */
export interface SiteSpec {
  label: string;
  widthM: number;
  depthM: number;
  /** 是否有已确认的人行入口（决定道路从真实入口起算，还是只给场内候选）。 */
  confirmedEntry: boolean;
}

/** 正例：场地充裕、入口已确认。 */
export const SPACIOUS_SITE: SiteSpec = { label: '充裕场地（70×50 m，已确认南门）', widthM: 70, depthM: 50, confirmedEntry: true };
/** 不足例：场地狭小到放不下核心内容——用来验证「空间不足时如实报缺口，不假装完成」。 */
export const CRAMPED_SITE: SiteSpec = { label: '不足场地（26×20 m，已确认南门）', widthM: 26, depthM: 20, confirmedEntry: true };

/** 共享契约的设施上限（supabase/functions/_shared/site-plan.ts：facilities.max(2000)）。矩阵按契约上限跑，不擅自抬高。 */
export const CONTRACT_FACILITY_LIMIT = 2000;

/** 单个分区实跑核对结果。 */
export interface ZoneAudit {
  zoneId: string;
  zoneName: string;
  recipeId: string;
  recipeVersion: number;
  /** 分区形态：keep-clear（保持畅通范围）本来就不摆物件，别的形态必须真有内容。 */
  shape: ZoneShape;
  /** 实际落在区里的实体件数（按 zoneId 数，不看 wanted）。 */
  facilityCount: number;
  /** 目标与实际分列：目标来自参数口径，实际从实体与净面积推导。 */
  target: number | null;
  actual: number;
  capacityLabel: string;
  unitCount: number;
  /** 区内通路净宽（米）：内缩留边 / 阵列走道 / 接口净宽三者取大。 */
  internalClearM: number;
  /** 外部连接：真正接到区界的道路条数。 */
  roadConnections: number;
  /** 配方要求接几侧（front = 只要正面；front-back = 前后台分离）。 */
  requiredSides: 'front' | 'front-back';
  /** 缺目录条目的**必需**件：「角色：原因」。有它就不算完成。 */
  missingRequired: string[];
  /** 缺目录条目的可选件：「角色：原因」。记在回执里，不挡完成。 */
  missingOptional: string[];
  /** 放不下 / 被用户移除的件：「角色：原因」。 */
  blocked: string[];
  /** 分区级缺口原话（空间不足、待核对、未接通等）。 */
  zoneGaps: string[];
  pavedM2: number;
  completion: ZoneCompletion;
}

/** 一轮（正例或不足例）的整体结果。 */
export interface ActivityCase {
  site: SiteSpec;
  zoneCount: number;
  facilityCount: number;
  roadCount: number;
  pavedM2: number;
  zones: ZoneAudit[];
  /** 整个方案里的缺口原话。 */
  gaps: string[];
  /** 设计假设。 */
  assumptions: string[];
  capacity: { target: number | null; actual: number };
  /** 这一轮里所有「缺目录条目」的角色（去重、排序）。 */
  missingRoles: string[];
  /** 其中属于**必需件**的角色——这些直接决定活动能不能算做完。 */
  missingRequiredRoles: string[];
  /** 方案本身是否仍是合法契约（共享 zod）。 */
  contractValid: boolean;
  /** 这一轮生成耗时（毫秒）——A25 要记录的预算触发耗时。 */
  durationMs: number;
}

/** 一类活动的支持状态行。 */
export interface ActivityMatrixRecord {
  activityId: string;
  label: string;
  /** 已列目录：官网名单里有。 */
  listed: boolean;
  /** 配方已编写：有活动配方，且引用的分区配方都在注册表里。 */
  recipeWritten: boolean;
  /** 生成已实现：正例真的落下了实体。 */
  generated: boolean;
  /** 不足例是否如实降级：空间不够时报缺口、不假装完成。 */
  degradesHonestly: boolean;
  /** 真实场景已验：本地测试不能冒充，一律「未验」。 */
  realSiteVerified: '未验';
  /** 静态结构缺口（必需件目录里没有 / 依赖现场条件）。 */
  staticSupport: ActivitySupport | null;
  positive: ActivityCase;
  insufficient: ActivityCase;
}

function sitePlan(spec: SiteSpec): SitePlanData {
  const width = spec.widthM;
  const depth = spec.depthM;
  const boundary = [{ x: 0, y: 0 }, { x: width, y: 0 }, { x: width, y: depth }, { x: 0, y: depth }];
  const nodes = spec.confirmedEntry
    ? [{ id: '00000000-0000-4000-8000-000000000001', kind: 'entry' as const, name: '南门', position: { x: width / 2, y: 0 }, verification: 'user-confirmed' as const, notes: '' }]
    : [];
  return { ...createStarterOutdoorPlan(), boundary, nodes, zones: [], facilities: [], routes: [], workers: [] };
}

/** 区内通路净宽：内缩留边、阵列走道、接口净宽三者取大——三者都是「区里留给人走的地方」。 */
function internalClearM(recipe: ZoneRecipeDef): number {
  const aisle = recipe.unit?.aisles;
  return Math.max(
    recipe.layout.insetM,
    aisle?.centerWidthM ?? 0,
    aisle?.crossWidthM ?? 0,
    recipe.access.minClearM,
  );
}

/** 真正接到这个区界的道路条数。 */
function roadConnections(plan: SitePlanData, zoneId: string): number {
  const zone = plan.zones.find(item => item.id === zoneId);
  if (!zone) return 0;
  return plan.routes.filter(route => route.purpose === 'road')
    .filter(route => outdoorCorridorStrips(route.points, (route.widthM ?? 1) + 1).some(strip => planRingsOverlap(zone.polygon, strip)))
    .length;
}

function componentGaps(components: readonly { role: string; required: boolean; status: string; note?: string }[]): { missingRequired: string[]; missingOptional: string[]; blocked: string[] } {
  const missingRequired: string[] = [];
  const missingOptional: string[] = [];
  const blocked: string[] = [];
  for (const component of components) {
    if (component.status === 'missing-catalog') {
      const text = `${component.role}：${component.note ?? '目录里没有'}`;
      if (component.required) missingRequired.push(text);
      else missingOptional.push(text);
    } else if (component.status === 'blocked') blocked.push(`${component.role}：${component.note ?? '放不下'}`);
    else if (component.status === 'excluded') blocked.push(`${component.role}：${component.note ?? '已被移除'}`);
  }
  return { missingRequired, missingOptional, blocked };
}

/** 把一轮生成结果核对成分区级台账。 */
export function auditCase(plan: SitePlanData, report: EventLayoutReport, site: SiteSpec, durationMs = 0): ActivityCase {
  const zones: ZoneAudit[] = report.zones.map(zone => {
    const recipe = zoneRecipeById(zone.recipeId);
    const owned = plan.facilities.filter(facility => facility.zoneId === zone.zoneId);
    const { missingRequired, missingOptional, blocked } = componentGaps(zone.components);
    return {
      zoneId: zone.zoneId,
      zoneName: zone.zoneName,
      recipeId: zone.recipeId,
      recipeVersion: zone.recipeVersion,
      shape: zone.shape,
      facilityCount: owned.length,
      target: zone.target,
      actual: zone.actual,
      capacityLabel: zone.capacityLabel,
      unitCount: zone.unitCount,
      internalClearM: recipe ? internalClearM(recipe) : 0,
      roadConnections: roadConnections(plan, zone.zoneId),
      requiredSides: recipe?.access.sides ?? 'front',
      missingRequired,
      missingOptional,
      blocked,
      zoneGaps: zone.gaps,
      pavedM2: zone.pavedM2,
      completion: zone.completion,
    };
  });
  return {
    site,
    zoneCount: plan.zones.length,
    facilityCount: plan.facilities.length,
    roadCount: plan.routes.filter(route => route.purpose === 'road').length,
    pavedM2: report.zones.reduce((sum, zone) => sum + zone.pavedM2, 0),
    zones,
    gaps: report.gaps,
    assumptions: report.assumptions,
    capacity: report.capacity,
    missingRoles: [...new Set(zones.flatMap(zone => [...zone.missingRequired, ...zone.missingOptional].map(text => text.split('：')[0]!)))].sort(),
    missingRequiredRoles: [...new Set(zones.flatMap(zone => zone.missingRequired.map(text => text.split('：')[0]!)))].sort(),
    contractValid: sitePlanDataSchema.safeParse(plan).success,
    durationMs,
  };
}

/** 跑一轮真实生成。 */
async function runCase(activityId: string, spec: SiteSpec, guests: number): Promise<{ plan: SitePlanData; report: EventLayoutReport; durationMs: number }> {
  const started = Date.now();
  const result = await buildEventLayout({
    plan: sitePlan(spec),
    activity: { id: activityId, params: { guests } },
    seed: 20261205,
    limits: { maxFacilities: CONTRACT_FACILITY_LIMIT },
  });
  return { plan: result.plan, report: result.report, durationMs: Date.now() - started };
}

/**
 * 官网 15 类的支持状态矩阵：每类一个正例（场地充裕）与一个不足例（场地狭小）。
 * 不足例的判定：必须报出空间缺口，且不许有分区自称「完成」。
 */
export async function runActivityMatrix(guests = 120): Promise<ActivityMatrixRecord[]> {
  const records: ActivityMatrixRecord[] = [];
  for (const activityId of OFFICIAL_ACTIVITY_IDS) {
    const activity = activityById(activityId);
    const written = !!activity && activity.zones.every(requirement => !!zoneRecipeById(requirement.recipe));
    const positive = await runCase(activityId, SPACIOUS_SITE, guests);
    const insufficient = await runCase(activityId, CRAMPED_SITE, guests);
    const positiveCase = auditCase(positive.plan, positive.report, SPACIOUS_SITE, positive.durationMs);
    const insufficientCase = auditCase(insufficient.plan, insufficient.report, CRAMPED_SITE, insufficient.durationMs);
    const generated = positiveCase.zoneCount > 0
      && positiveCase.facilityCount > 0
      && positiveCase.contractValid
      && new Set(positive.plan.facilities.map(item => item.id)).size === positive.plan.facilities.length
      && positive.plan.facilities.every(item => !!item.templateId);
    const degradesHonestly = insufficientCase.gaps.length > 0
      && (insufficientCase.zoneCount < positiveCase.zoneCount || insufficientCase.capacity.actual < positiveCase.capacity.actual)
      && insufficientCase.zones.every(zone => zone.completion !== 'complete' || (zone.missingRequired.length === 0 && zone.roadConnections > 0));
    records.push({
      activityId,
      label: activity?.label ?? activityId,
      listed: OFFICIAL_ACTIVITY_IDS.includes(activityId),
      recipeWritten: written,
      generated,
      degradesHonestly,
      realSiteVerified: '未验',
      staticSupport: activitySupport(activityId),
      positive: positiveCase,
      insufficient: insufficientCase,
    });
  }
  return records;
}

/** 活动矩阵的 Markdown 台账（给计划 §17 回填用）。 */
export function renderMatrixMarkdown(records: readonly ActivityMatrixRecord[]): string {
  const head = '| 活动 | 已列目录 | 配方已编写 | 生成已实现 | 本地已验 | 真实场景已验 | 正例分区 / 件数 | 不足例缺口 | 缺件角色 |';
  const divider = '| --- | --- | --- | --- | --- | --- | --- | --- | --- |';
  const rows = records.map(record => [
    `${record.label}（${record.activityId}）`,
    record.listed ? '是' : '否',
    record.recipeWritten ? '是' : '否',
    record.generated ? '是' : '否',
    record.generated && record.degradesHonestly ? '是' : '否',
    record.realSiteVerified,
    `${record.positive.zoneCount} 区 / ${record.positive.facilityCount} 件`,
    `${record.insufficient.gaps.length} 条`,
    record.positive.missingRoles.join('、') || '无',
  ].join(' | '));
  return [head, divider, ...rows].join('\n');
}
