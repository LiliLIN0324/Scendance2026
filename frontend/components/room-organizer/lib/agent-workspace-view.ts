import type { AgentPlan } from '../../../../supabase/functions/_shared/agent-events';
import { toolLabel } from '@/lib/agent-tool-usage';

/**
 * Agent 工作台的唯一展示视图。
 *
 * 这里只做「把真实回执整理成用户能读的结构」，不生成结论：
 * - 没有 tool 事件就没有步骤；没有 proposal 就没有检查结果；
 * - 空 warnings 不等于全部通过；没有逐条检查就写「未提供」；
 * - 没有 base/candidate 就不算改动数；缺字段不补零。
 *
 * 纯函数，不 import React、不读 localStorage、不发请求。
 */

export type WorkspacePhase = 'survey' | 'locate' | 'compose' | 'deliver';
export type WorkspaceStatus = 'idle' | 'running' | 'partial' | 'failed' | 'done';
export type WorkspaceOutcome = 'success' | 'failed' | 'unknown' | null;

export interface WorkspaceRunEvent {
  seq: number;
  tool: string;
  stage: 'started' | 'finished';
  outcome: WorkspaceOutcome;
  /** 服务端已给的参数摘要；没有就不显示。 */
  argsSummary?: string | null;
  durationMs?: number | null;
  itemCount?: number | null;
}

export interface WorkspaceRunStep {
  toolName: string;
  outcome?: 'running' | 'done' | 'error';
  durationMs?: number;
  thought?: string;
  itemCount?: number;
}

export interface WorkspaceRun {
  isRunning: boolean;
  phase?: WorkspacePhase | null;
  plan?: AgentPlan | null;
  eventLog?: readonly WorkspaceRunEvent[];
  stepLog?: readonly WorkspaceRunStep[];
  emptyOutcome?: boolean;
}

export interface WorkspaceSceneObject {
  id: string;
  assetId?: string | null | undefined;
  position?: { x: number; z: number } | undefined;
  rotation?: number | undefined;
}

export interface WorkspaceProposal {
  base_scene?: {
    objects: readonly WorkspaceSceneObject[];
    venue?: { width: number; depth: number; height?: number; entrances?: readonly unknown[] } | null;
  } | null;
  candidate?: { objects: readonly WorkspaceSceneObject[] } | null;
  warnings?: readonly { code: string; ids: readonly string[] }[] | null;
  explanation?: string | null;
}

export interface WorkspaceSiteFact {
  id: string;
  label: string;
  value: string;
  source?: string | undefined;
}

export interface WorkspaceSiteRead {
  confirmed?: readonly WorkspaceSiteFact[] | null;
  inferred?: readonly WorkspaceSiteFact[] | null;
  unknown?: readonly WorkspaceSiteFact[] | null;
}

export interface WorkspaceMemoryFact {
  id: string;
  text: string;
  source: 'user' | 'agent';
  createdAt?: string | undefined;
}

export interface WorkspaceMemory {
  project?: readonly WorkspaceMemoryFact[] | null;
  studio?: readonly WorkspaceMemoryFact[] | null;
  /** 本次运行确实把记忆注入了上下文；没有证据不要置 true。 */
  applied?: boolean | undefined;
}

export interface WorkspaceStepView {
  seq: number;
  tool: string;
  label: string;
  status: 'running' | 'success' | 'failed' | 'unknown';
  detail: string | null;
  durationMs: number | null;
  itemCount: number | null;
}

export interface WorkspaceCheckView {
  id: string;
  code: string | null;
  label: string;
  status: 'attention' | 'unknown' | 'passed';
  detail: string | null;
}

export interface WorkspaceChangeView {
  added: number;
  removed: number;
  moved: number;
  replaced: number;
  total: number;
}

export interface AgentWorkspaceView {
  status: WorkspaceStatus;
  phase: WorkspacePhase | null;
  plan: AgentPlan | null;
  site: {
    confirmed: WorkspaceSiteFact[];
    inferred: WorkspaceSiteFact[];
    unknown: WorkspaceSiteFact[];
  };
  steps: WorkspaceStepView[];
  checks: {
    attention: WorkspaceCheckView[];
    unknown: WorkspaceCheckView[];
    /** 没有逐条通过项时为空；空数组不等于「全部通过」。 */
    passed: WorkspaceCheckView[];
  };
  change: WorkspaceChangeView | null;
  memory: {
    project: WorkspaceMemoryFact[];
    studio: WorkspaceMemoryFact[];
    applied: boolean;
  };
}

const PHASES = new Set<WorkspacePhase>(['survey', 'locate', 'compose', 'deliver']);

function safeArray<T>(value: readonly T[] | null | undefined): T[] {
  return Array.isArray(value) ? [...value] : [];
}

function phaseOf(value: unknown): WorkspacePhase | null {
  return typeof value === 'string' && PHASES.has(value as WorkspacePhase) ? value as WorkspacePhase : null;
}

/** 运行状态只从真实状态推导；空结果算失败，有计划未完成算部分完成。 */
export function workspaceStatus(run: WorkspaceRun): WorkspaceStatus {
  if (run.isRunning) return 'running';
  if (run.emptyOutcome) return 'failed';
  const steps = safeArray(run.eventLog).length + safeArray(run.stepLog).length;
  const plan = run.plan;
  if (!steps && !plan) return 'idle';
  if (plan && plan.items.some(item => item.status === 'pending' || item.status === 'doing')) return 'partial';
  return 'done';
}

function eventStep(event: WorkspaceRunEvent): WorkspaceStepView {
  const status = event.stage === 'started'
    ? 'running'
    : event.outcome === 'failed' ? 'failed' : event.outcome === 'success' ? 'success' : 'unknown';
  return {
    seq: event.seq,
    tool: event.tool,
    label: toolLabel(event.tool),
    status,
    detail: typeof event.argsSummary === 'string' && event.argsSummary.trim() ? event.argsSummary.trim() : null,
    durationMs: typeof event.durationMs === 'number' && event.durationMs > 0 ? event.durationMs : null,
    itemCount: typeof event.itemCount === 'number' && Number.isFinite(event.itemCount) ? event.itemCount : null,
  };
}

function localStep(step: WorkspaceRunStep, index: number): WorkspaceStepView {
  const status = step.outcome === 'running' ? 'running' : step.outcome === 'error' ? 'failed' : 'success';
  return {
    seq: index + 1,
    tool: step.toolName,
    label: toolLabel(step.toolName),
    status,
    detail: step.thought?.trim() || null,
    durationMs: typeof step.durationMs === 'number' && step.durationMs > 0 ? step.durationMs : null,
    itemCount: typeof step.itemCount === 'number' && Number.isFinite(step.itemCount) ? step.itemCount : null,
  };
}

/** 有事件就用事件；没有事件才退回本机步骤。事件按 started 一行，避免一个调用两行。 */
export function workspaceSteps(run: WorkspaceRun): WorkspaceStepView[] {
  const events = safeArray(run.eventLog);
  if (events.length) {
    const rows: WorkspaceStepView[] = [];
    for (const event of events) {
      if (event.stage === 'started') {
        rows.push(eventStep(event));
        continue;
      }
      // 结束帧回填最近一条同工具、仍在跑的记录；同一工具多次调用不会互相覆盖。
      for (let index = rows.length - 1; index >= 0; index -= 1) {
        const row = rows[index]!;
        if (row.tool !== event.tool || row.status !== 'running') continue;
        rows[index] = {
          ...row,
          status: event.outcome === 'failed' ? 'failed' : event.outcome === 'success' ? 'success' : 'unknown',
          durationMs: typeof event.durationMs === 'number' && event.durationMs > 0 ? event.durationMs : row.durationMs,
          itemCount: typeof event.itemCount === 'number' && Number.isFinite(event.itemCount) ? event.itemCount : row.itemCount,
        };
        break;
      }
    }
    return run.isRunning ? rows : rows.map(row => row.status === 'running' ? { ...row, status: 'unknown' } : row);
  }
  return safeArray(run.stepLog).map(localStep);
}

function objectMap(scene: { objects: readonly WorkspaceSceneObject[] } | null | undefined): Map<string, WorkspaceSceneObject> {
  return new Map(safeArray(scene?.objects).map(object => [object.id, object]));
}

function samePosition(a: WorkspaceSceneObject, b: WorkspaceSceneObject): boolean {
  if (!a.position || !b.position) return true;
  return Math.abs(a.position.x - b.position.x) < 1e-6 && Math.abs(a.position.z - b.position.z) < 1e-6;
}

/** 按 id 逐件比增删改；没有 base/candidate 就返回 null，不拿总数冒充改动。 */
export function workspaceChange(proposal: WorkspaceProposal | null | undefined): WorkspaceChangeView | null {
  if (!proposal?.base_scene || !proposal.candidate) return null;
  const base = objectMap(proposal.base_scene);
  const next = objectMap(proposal.candidate);
  let added = 0;
  let removed = 0;
  let moved = 0;
  let replaced = 0;
  for (const [id, object] of next) {
    const before = base.get(id);
    if (!before) { added += 1; continue; }
    if ((before.assetId ?? null) !== (object.assetId ?? null)) { replaced += 1; continue; }
    if (!samePosition(before, object) || (before.rotation ?? 0) !== (object.rotation ?? 0)) moved += 1;
  }
  for (const id of base.keys()) if (!next.has(id)) removed += 1;
  return { added, removed, moved, replaced, total: base.size + added - removed };
}

/** 检查项短名：只回答「哪一类没核验」，详细结论仍留在方案卡里，避免同一句出现两次。 */
function warningShortLabel(code: string): string {
  if (code === 'SAFETY_CHECKS_UNKNOWN') return '安全条件尚未核验';
  if (code === 'SEATING_ALLOCATION_UNVERIFIED') return '桌椅配比尚未核验';
  if (code === 'SEATING_HEADCOUNT_UNVERIFIED') return '人数来源尚未核验';
  if (code === 'SEATING_SPECS_UNVERIFIED') return '桌椅规格尚未核验';
  if (/^(?:SHARED_)?SEATING_SHORTFALL:/u.test(code)) return '座位数量不足';
  if (code === 'OVERLAP') return '物件重叠';
  if (code === 'OUT_OF_BOUNDS') return '超出场地边界';
  return '待检查事项';
}

/**
 * 只把 proposal 真正返回的 warnings 列为「需注意」。
 *
 * 没有 proposal / 没有逐条检查结果时，明确列「未知」；绝不把 warnings=[] 写成
 * 「全部通过」——空数组只表示这次没有返回 warning。
 */
export function workspaceChecks(proposal: WorkspaceProposal | null | undefined): AgentWorkspaceView['checks'] {
  if (!proposal) {
    return {
      attention: [],
      unknown: [{ id: 'no-proposal', code: null, label: '本次没有可用的检查回执', status: 'unknown', detail: null }],
      passed: [],
    };
  }
  const warnings = safeArray(proposal.warnings);
  const attention = warnings.map((warning, index) => ({
    id: `warning-${index}`,
    // 原始 code 不直接上屏；这里只给短分类，完整结论由方案卡承担。
    code: null,
    label: warningShortLabel(warning.code),
    status: 'attention' as const,
    detail: null,
  }));
  return {
    attention,
    unknown: attention.length === 0
      ? [{ id: 'no-warning-no-pass', code: null, label: '没有返回 warning；这不等于全部通过', status: 'unknown', detail: null }]
      : [],
    passed: [],
  };
}

/** 从服务端 base_scene.venue 直接读场地事实；没有 venue 就返回空，不推断。 */
export function siteFactsFromProposal(proposal: WorkspaceProposal | null | undefined): { confirmed: WorkspaceSiteFact[]; inferred: WorkspaceSiteFact[]; unknown: WorkspaceSiteFact[] } {
  const venue = proposal?.base_scene?.venue;
  if (!venue || !Number.isFinite(venue.width) || !Number.isFinite(venue.depth) || venue.width <= 0 || venue.depth <= 0) {
    return { confirmed: [], inferred: [], unknown: [] };
  }
  const meters = (value: number) => String(Math.round(value * 100) / 100);
  const confirmed: WorkspaceSiteFact[] = [
    { id: 'venue-size', label: '场地尺寸', value: `${meters(venue.width)}×${meters(venue.depth)} 米`, source: '场景' },
  ];
  if (typeof venue.height === 'number' && Number.isFinite(venue.height) && venue.height > 0) {
    confirmed.push({ id: 'venue-height', label: '净高', value: `${meters(venue.height)} 米`, source: '场景' });
  }
  if (Array.isArray(venue.entrances) && venue.entrances.length > 0) {
    confirmed.push({ id: 'venue-entrances', label: '出入口', value: `${venue.entrances.length} 个`, source: '场景' });
  }
  return { confirmed, inferred: [], unknown: [] };
}

function cleanFacts(value: readonly WorkspaceSiteFact[] | null | undefined): WorkspaceSiteFact[] {
  return safeArray(value)
    .filter(fact => fact && typeof fact.label === 'string' && fact.label.trim() && typeof fact.value === 'string' && fact.value.trim())
    .map(fact => ({ ...fact, label: fact.label.trim(), value: fact.value.trim() }));
}

function cleanMemory(value: readonly WorkspaceMemoryFact[] | null | undefined): WorkspaceMemoryFact[] {
  return safeArray(value)
    .filter(fact => fact && typeof fact.text === 'string' && fact.text.trim())
    .map(fact => ({ ...fact, text: fact.text.trim() }));
}

/** 统一入口：所有卡片只读这一份 view，组件不再各自算。 */
export function buildAgentWorkspaceView(input: {
  run: WorkspaceRun;
  proposal?: WorkspaceProposal | null;
  site?: WorkspaceSiteRead | null;
  memory?: WorkspaceMemory | null;
}): AgentWorkspaceView {
  const run = input.run;
  return {
    status: workspaceStatus(run),
    phase: phaseOf(run.phase),
    plan: run.plan ?? null,
    site: {
      confirmed: cleanFacts(input.site?.confirmed),
      inferred: cleanFacts(input.site?.inferred),
      unknown: cleanFacts(input.site?.unknown),
    },
    steps: workspaceSteps(run),
    checks: workspaceChecks(input.proposal),
    change: workspaceChange(input.proposal),
    memory: {
      project: cleanMemory(input.memory?.project),
      studio: cleanMemory(input.memory?.studio),
      applied: input.memory?.applied === true,
    },
  };
}
