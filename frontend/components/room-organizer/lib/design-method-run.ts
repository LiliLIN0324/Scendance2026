/**
 * 设计方法在编辑器里的落地层。
 *
 * 方法正文与选择规则在 `supabase/functions/_shared/design-methods.ts`（前后端共用一份），
 * 这里只做三件编辑器才有的事：
 * 1. 把文本作用域落成真实 zoneId / 对象 id；
 * 2. 对「只改一个区」做应用前后的漂移检查；
 * 3. 用现有确定性校验（planConflictIssues 等）跑质检，未运行的检查保持「未检查」。
 *
 * 这里不产生第二套场景数据：读的是同一个 SitePlanData，结果回给现有任务卡/校验链路。
 */
import {
  selectDesignMethods,
  type DesignMethodId,
  type MethodSelection,
  type TurnScope,
} from '../../../../supabase/functions/_shared/design-methods';
import type { SitePlanData } from '../../../../supabase/functions/_shared/site-plan';
import { planConflictIssues, PLAN_CONFLICT_CATEGORY_LABELS } from './site-plan-conflicts';
import { planVersion } from './outdoor-agent-contract';
import { ringArea } from './zone-polygon';

export interface MethodTurnInput {
  instruction: string;
  brief?: string;
  plan: SitePlanData;
  attachedImages?: number;
  hasBrandFacts?: boolean;
}

export interface MethodTurnPlan {
  selection: MethodSelection;
  scope: TurnScope & { zoneIds: string[]; lockedFacilityIds: string[] };
  /** 本轮开头给用户看的一行方法依据（接现有任务卡，不新增常驻按钮）。 */
  note: string;
  /** 需要一并更新的下游产物；只说明失效范围，不在这里重做。 */
  downstream: { shots: boolean; package: boolean };
}

export function planDesignTurn(input: MethodTurnInput): MethodTurnPlan {
  const selection = selectDesignMethods({
    instruction: input.instruction,
    brief: input.brief ?? '',
    hasPlan: input.plan.zones.length + input.plan.facilities.length + input.plan.routes.length > 0,
    planZoneNames: input.plan.zones.map(zone => zone.name),
    hasVenueBoundary: input.plan.boundary.length >= 3,
    hasMeasuredScale: !!input.plan.anchor,
    hasLockedItems: input.plan.facilities.some(item => item.locked),
    attachedImages: input.attachedImages ?? 0,
    hasBrandFacts: input.hasBrandFacts ?? false,
  });
  const wanted = new Set(selection.scope.zoneNames);
  const zoneIds = input.plan.zones.filter(zone => wanted.has(zone.name.trim())).map(zone => zone.id);
  const lockedFacilityIds = input.plan.facilities
    .filter(item => item.locked && (zoneIds.length === 0 || (item.zoneId !== undefined && zoneIds.includes(item.zoneId))))
    .map(item => item.id);
  const scope = { ...selection.scope, zoneIds, lockedFacilityIds };
  const methods = selection.methods.map(item => `${item.id} ${methodName(item.id)}`);
  const note = methods.length
    ? `本轮按 ${methods.join('、')}（${selection.versionStamp}）`
    : '本轮不加载设计方法';
  return {
    selection,
    scope,
    note,
    downstream: {
      shots: selection.task === 'local-edit' || selection.task === 'camera' || selection.scope.zoneNames.length > 0,
      package: selection.task === 'local-edit' || selection.task === 'delivery',
    },
  };
}

function methodName(id: DesignMethodId): string {
  switch (id) {
    case 'M01': return '需求成稿';
    case 'M02': return '场地证据';
    case 'M03': return '活动编排';
    case 'M04': return '空间推演';
    case 'M05': return '风格基准';
    case 'M06': return '物料取舍';
    case 'M07': return '局部改版';
    case 'M08': return '机位叙事';
    case 'M09': return '视觉转译';
    case 'M10': return '方案质检';
    case 'M11': return '客户提案';
    case 'M12': return '执行交接';
  }
}

/* ------------------------------------------------------------------ */
/* 「只改一个区」的应用前后检查                                        */
/* ------------------------------------------------------------------ */

export type ScopeViolationKind = 'outside-zone' | 'preserved-changed' | 'excluded-reintroduced' | 'locked-changed';

export interface ScopeViolation {
  kind: ScopeViolationKind;
  message: string;
  zoneIds: string[];
  facilityIds: string[];
}

export interface ScopeGateResult {
  ok: boolean;
  violations: ScopeViolation[];
  /** 有变化但在允许范围（目标区、新增连接路）的说明，供卡片展示。 */
  changes: string[];
}

interface Entity {
  id: string;
  name?: string | undefined;
  zoneId?: string | undefined;
  locked?: boolean | undefined;
}

function byId<T extends Entity>(rows: readonly T[]): Map<string, T> {
  return new Map(rows.map(row => [row.id, row]));
}

function sameEntity(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * 局部改版闸：目标区外的分区/设施不得被改动，保留项不得消失或改身份，
 * 排除项不得被配方默认值加回。失败时调用方应整体拒绝这次应用，而不是部分保留。
 */
export function checkEditScope(input: {
  before: SitePlanData;
  after: SitePlanData;
  scope: TurnScope & { zoneIds: string[] };
}): ScopeGateResult {
  const { before, after, scope } = input;
  if (scope.mode !== 'local' || !scope.narrowed || scope.zoneIds.length === 0) return { ok: true, violations: [], changes: [] };
  const violations: ScopeViolation[] = [];
  const changes: string[] = [];
  const targetZones = new Set(scope.zoneIds);
  const narrowed = scope.narrowed && targetZones.size > 0;

  // 1) 分区：目标区之外的内容不得变化。
  const beforeZones = byId<SitePlanData['zones'][number]>(before.zones);
  const afterZones = byId<SitePlanData['zones'][number]>(after.zones);
  for (const [id, zone] of beforeZones) {
    if (targetZones.has(id)) continue;
    const next = afterZones.get(id);
    if (!next) {
      violations.push({ kind: 'outside-zone', message: `无关分区「${zone.name}」被删除`, zoneIds: [id], facilityIds: [] });
      continue;
    }
    if (!sameEntity(zone, next)) {
      violations.push({ kind: 'outside-zone', message: `无关分区「${zone.name}」内容被改动`, zoneIds: [id], facilityIds: [] });
    }
  }
  for (const [id, zone] of afterZones) {
    if (beforeZones.has(id) || targetZones.has(id)) continue;
    violations.push({ kind: 'outside-zone', message: `目标区之外新增了分区「${zone.name}」`, zoneIds: [id], facilityIds: [] });
  }

  // 2) 设施：目标区内可动；区外只允许「原本不存在的新件」出现在目标区。
  const beforeFacilities = byId<SitePlanData['facilities'][number]>(before.facilities);
  const afterFacilities = byId<SitePlanData['facilities'][number]>(after.facilities);
  for (const [id, item] of beforeFacilities) {
    const next = afterFacilities.get(id);
    const inTarget = item.zoneId !== undefined && targetZones.has(item.zoneId);
    if (inTarget) {
      if (!next) changes.push(`目标区设施「${item.name}」已移除`);
      else if (!sameEntity(item, next)) changes.push(`目标区设施「${item.name}」已调整`);
      continue;
    }
    if (narrowed) {
      if (!next && item.locked) {
        violations.push({ kind: 'locked-changed', message: `锁定设施「${item.name}」被删除`, zoneIds: [], facilityIds: [id] });
      } else if (!next) {
        violations.push({ kind: 'outside-zone', message: `无关设施「${item.name}」被删除`, zoneIds: [], facilityIds: [id] });
      } else if (!sameEntity(item, next)) {
        violations.push({
          kind: item.locked ? 'locked-changed' : 'outside-zone',
          message: `${item.locked ? '锁定' : '无关'}设施「${item.name}」被改动`,
          zoneIds: [],
          facilityIds: [id],
        });
      }
    }
  }
  if (narrowed) {
    for (const [id, item] of afterFacilities) {
      if (beforeFacilities.has(id)) continue;
      if (item.zoneId === undefined || !targetZones.has(item.zoneId)) {
        violations.push({
          kind: 'outside-zone',
          message: `目标区之外新增了设施「${item.name}」`,
          zoneIds: item.zoneId ? [item.zoneId] : [],
          facilityIds: [id],
        });
      }
    }
  }

  // 3) 保留项与排除项按名字核对：保留的不能消失，排除的不能复活。
  for (const name of scope.preserved) {
    const had = before.zones.some(zone => zone.name.includes(name))
      || before.facilities.some(item => item.name.includes(name));
    if (!had) continue;
    const still = after.zones.some(zone => zone.name.includes(name))
      || after.facilities.some(item => item.name.includes(name));
    if (!still) {
      violations.push({ kind: 'preserved-changed', message: `保留项「${name}」在本次修改后消失`, zoneIds: [], facilityIds: [] });
    }
  }
  for (const name of scope.excluded) {
    const had = before.zones.some(zone => zone.name.includes(name))
      || before.facilities.some(item => item.name.includes(name));
    if (had) continue;
    const added = after.zones.some(zone => zone.name.includes(name))
      || after.facilities.some(item => item.name.includes(name));
    if (added) {
      violations.push({ kind: 'excluded-reintroduced', message: `你排除过的「${name}」被重新加回`, zoneIds: [], facilityIds: [] });
    }
  }

  return { ok: violations.length === 0, violations, changes };
}

export function scopeRefusal(violations: readonly ScopeViolation[]): string {
  const first = violations[0];
  const rest = violations.length > 1 ? `（另有 ${violations.length - 1} 处）` : '';
  return `${first?.message ?? '本次修改超出作用区'}${rest}。已保留原方案，未应用这次修改。`;
}

/**
 * 「检查 + 顺手改」不能被只读质检截断：先摘掉否定句（不要改图/别动舞台），
 * 再看是否仍有明确的改动动词。纯检查返回 false，检查并新增/调整返回 true。
 */
export function wantsPlanMutation(instruction: string): boolean {
  const stripped = instruction.replace(
    /(?:不要|别|不用|无需|不许|不得)(?:改|动|调整|重做|加|删|换|挪|移)[^，。；;！!？?\n]*/g,
    '',
  );
  return /(?:加|新增|删|去掉|移除|改|换|挪|移|调整|重排|布置|设计|排布|摆放|放|摆)/.test(stripped);
}

/* ------------------------------------------------------------------ */
/* 方案质检                                                            */
/* ------------------------------------------------------------------ */

export type QualityStatus = 'pass' | 'blocker' | 'warn' | 'unchecked';

export interface QualityFinding {
  id: string;
  category: 'requirement' | 'geometry' | 'evidence' | 'style' | 'delivery';
  status: QualityStatus;
  title: string;
  detail: string;
  zoneIds: string[];
  facilityIds: string[];
  routeIds: string[];
  /** 应退回哪一步返修；null 表示只需说明，不触发布局重算。 */
  retry: DesignMethodId | null;
}

export interface QualityReport {
  ok: boolean;
  findings: QualityFinding[];
  unchecked: string[];
  checked: string[];
  /** 供任务卡直接显示的一行结论。 */
  summary: string;
}

export interface QualityInput {
  plan: SitePlanData;
  selection: MethodSelection;
  brief?: string;
  /** 用户是否要求出正式交付/执行材料。 */
  deliveryRequested?: boolean;
  /** 当前确认版的方案指纹；没有确认记录时传 null。 */
  confirmedVersion?: string | null;
  /** 已确认品牌事实；没有时风格项只标未检查。 */
  hasBrandFacts?: boolean;
}

function headcountOf(text: string): number | null {
  const match = /(\d{1,5})\s*(?:人|位|名)/.exec(text);
  if (!match) return null;
  const value = Number(match[1]);
  return Number.isFinite(value) && value > 0 ? value : null;
}

export function runPlanQualityCheck(input: QualityInput): QualityReport {
  const { plan, selection } = input;
  const findings: QualityFinding[] = [];
  const checked: string[] = [];
  const unchecked: string[] = [];

  // 1) 需求覆盖：已存在分区名、排除项、保留项。
  checked.push('需求覆盖');
  const names = [...plan.zones.map(zone => zone.name), ...plan.facilities.map(item => item.name)];
  for (const name of selection.scope.zoneNames) {
    if (!names.some(value => value.includes(name))) {
      findings.push({
        id: `missing-zone:${name}`, category: 'requirement', status: 'blocker',
        title: `缺少你点名的「${name}」`, detail: '方案里没有同名分区或设施。', zoneIds: [], facilityIds: [], routeIds: [], retry: 'M04',
      });
    }
  }
  for (const name of selection.scope.excluded) {
    if (names.some(value => value.includes(name))) {
      findings.push({
        id: `excluded:${name}`, category: 'requirement', status: 'blocker',
        title: `你排除的「${name}」仍在方案里`, detail: '排除项优先于配方默认值。', zoneIds: [], facilityIds: [], routeIds: [], retry: 'M04',
      });
    }
  }
  for (const name of selection.scope.preserved) {
    const before = `${input.brief ?? ''}`;
    if (!before.includes(name)) continue;
    if (!names.some(value => value.includes(name))) {
      findings.push({
        id: `preserved:${name}`, category: 'requirement', status: 'blocker',
        title: `要求保留的「${name}」不在方案里`, detail: '保留项缺失，不能按新方案交付。', zoneIds: [], facilityIds: [], routeIds: [], retry: 'M04',
      });
    }
  }

  // 2) 几何：读现有确定性冲突器，不另写一套规则。
  checked.push('几何');
  const conflicts = planConflictIssues(plan);
  for (const issue of conflicts) {
    findings.push({
      id: `geometry:${issue.key}`, category: 'geometry',
      status: issue.status === 'conflict' ? 'blocker' : 'warn',
      title: PLAN_CONFLICT_CATEGORY_LABELS[issue.category],
      detail: issue.message,
      zoneIds: issue.zoneId ? [issue.zoneId] : [],
      facilityIds: issue.facilityId ? [issue.facilityId] : [],
      routeIds: issue.routeIds,
      retry: 'M04',
    });
  }

  // 3) 证据：边界与米制依据。没有就标未检查，不算通过。
  const boundaryOk = plan.boundary.length >= 3;
  const scaleOk = !!plan.anchor;
  if (!boundaryOk) unchecked.push('场地边界未确认');
  if (!scaleOk) unchecked.push('米制尺度依据未确认');
  if (boundaryOk && scaleOk) checked.push('场地证据');
  else findings.push({
    id: 'evidence:base', category: 'evidence', status: 'unchecked',
    title: '场地证据不完整', detail: `${!boundaryOk ? '缺少边界；' : ''}${!scaleOk ? '缺少定位/尺度依据；' : ''}只能出关系候选，不能宣布尺寸合格。`,
    zoneIds: [], facilityIds: [], routeIds: [], retry: null,
  });

  // 4) 容量：有人数才估，且只标「待核实」，不当通过；没人就不出任何人数。
  //    专业审查没有接入核验规则，一律列未检查，不能因为「没报错」就算通过。
  if (selection.methods.some(item => item.id === 'M10')) {
    unchecked.push('消防/疏散、标识/导向、无障碍（未接入核验规则）');
  }
  const headcount = headcountOf(input.brief ?? '');
  if (headcount === null) unchecked.push('人数未确认，容量未核算');
  else {
    const audience = plan.zones.find(zone => /观演|观众|交流|分享/.test(zone.name));
    const area = audience ? ringArea(audience.polygon) : null;
    if (typeof area === 'number' && area > 0) {
      const upper = Math.floor(area / 1.0);
      const short = headcount > upper;
      findings.push({
        id: 'capacity:estimate', category: 'requirement', status: 'warn',
        title: short ? '面积可能不够，容量待核实' : '容量为面积估算，不是核定',
        detail: short
          ? `${audience!.name} ${area.toFixed(1)} m²，按 1.0 m²/人上限约 ${upper} 人，低于你给的 ${headcount} 人；需扣除通道、舞台与设备占地后重算。`
          : `${audience!.name} ${area.toFixed(1)} m²，按 1.0 m²/人估算约 ${upper} 人，可覆盖你给的 ${headcount} 人；仍需扣除通道、舞台与设备占地后核定。`,
        zoneIds: [audience!.id], facilityIds: [], routeIds: [], retry: null,
      });
      checked.push('容量估算');
    } else unchecked.push('人数已知，但没有可核算的观众区面积');
  }

  // 5) 风格：有品牌事实才检查；没有就如实未检查。
  if (selection.methods.some(item => item.id === 'M05')) {
    if (input.hasBrandFacts) checked.push('风格基准');
    else {
      unchecked.push('品牌/风格事实未确认');
      findings.push({
        id: 'style:unknown', category: 'style', status: 'unchecked',
        title: '风格依据未确认', detail: '没有品牌色值或规范，本轮不判断是否「像品牌」。',
        zoneIds: [], facilityIds: [], routeIds: [], retry: null,
      });
    }
  }

  // 6) 交付身份：布局变了，旧确认不能直接出正式包。
  if (input.deliveryRequested) {
    const current = planVersion(plan);
    if (!input.confirmedVersion) {
      findings.push({
        id: 'delivery:unconfirmed', category: 'delivery', status: 'blocker',
        title: '还没有确认版', detail: '正式交付包必须绑定确认记录；当前只有草案。',
        zoneIds: [], facilityIds: [], routeIds: [], retry: 'M12',
      });
    } else if (input.confirmedVersion !== current) {
      findings.push({
        id: 'delivery:stale', category: 'delivery', status: 'blocker',
        title: '确认版已过期', detail: '方案在确认后又被修改，旧确认不能复用给新内容。',
        zoneIds: [], facilityIds: [], routeIds: [], retry: 'M12',
      });
    } else checked.push('交付身份');
  }

  const blockers = findings.filter(item => item.status === 'blocker');
  const warns = findings.filter(item => item.status === 'warn');
  const summary = blockers.length
    ? `${blockers.length} 项需返修${warns.length ? `，${warns.length} 项待核实` : ''}${unchecked.length ? `；${unchecked.length} 项未检查` : ''}`
    : warns.length
      ? `没有硬冲突；${warns.length} 项待核实${unchecked.length ? `，${unchecked.length} 项未检查` : ''}`
      : `已检查项通过${unchecked.length ? `；${unchecked.length} 项未检查` : ''}`;
  return { ok: blockers.length === 0, findings, unchecked, checked, summary };
}

export function qualitySummaryLine(report: QualityReport): string {
  return `方案质检：${report.summary}。`;
}

/** 交付身份闸：布局变了以后，旧确认不能直接用于正式包。 */
export function deliveryIdentityGate(input: {
  currentVersion: string;
  confirmedVersion: string | null;
  requested: 'draft' | 'formal';
}): { ok: boolean; reason: string | null } {
  if (input.requested === 'draft') return { ok: true, reason: null };
  if (!input.confirmedVersion) return { ok: false, reason: '还没有确认版，正式包需要先确认。' };
  if (input.confirmedVersion !== input.currentVersion) {
    return { ok: false, reason: '方案在确认后被修改，旧确认不能用于正式包；请重新确认。' };
  }
  return { ok: true, reason: null };
}
