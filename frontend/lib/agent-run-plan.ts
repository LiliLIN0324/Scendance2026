import { agentPlanMaxItems, type AgentPlan } from '../../supabase/functions/_shared/agent-events';
import type { AgentRunEvent } from './agent-run-events';

/**
 * 运行清单的两个来源，合成同一种视图。
 *
 * - `plan`：模型自己列的清单（服务端 plan 帧）。「这一趟要做什么」是它说的。
 * - `pipeline`：本产品的固定流水线（读场地 → 找落点 → 试排 → 检查 → 交候选 → 物料）。
 *   模型没给清单时，用真实工具事件点亮这六关；没发生过的关卡保持未做。
 *
 * 两者都只把真实状态往上摆：`plan` 的状态是模型的声明，`pipeline` 的状态是工具回执。
 * 前端不推断「大概做完了」，也不把清单当执行记录。
 */

export type RunChecklistStatus = 'pending' | 'doing' | 'done' | 'failed' | 'skipped';

export interface RunChecklistRow {
  id: string;
  label: string;
  status: RunChecklistStatus;
}

export interface RunChecklistView {
  source: 'plan' | 'pipeline';
  rows: RunChecklistRow[];
  /** 已完成项数（只数 done）。 */
  done: number;
  total: number;
  /**
   * 清单里没有对应亮项时，「此刻在做什么」的一句话。
   * 已经在清单里高亮当前项时为 null——同一句不渲染两处。
   */
  currentLabel: string | null;
}

/** 已完成/跳过/失败都是「有结论」的状态：模型重发清单时不能把它们改回未做。 */
const TERMINAL: ReadonlySet<RunChecklistStatus> = new Set(['done', 'failed', 'skipped']);

/**
 * 整表覆盖 + 单调收敛。
 *
 * 模型每次发完整清单，但它会重发、会改写：同一 id 已经 done 的项，不得因为下一版写成
 * pending/doing 而在界面上退回去（进度条倒退是最容易被误读的假信号）。反过来，
 * failed 之后重试成功可以直接转 done——那是真进展。
 *
 * 已经做过的项被模型从表里删掉时保留在末尾：做过的不会因为一次重写就消失。
 */
export function mergePlan(previous: AgentPlan | null, next: AgentPlan): AgentPlan {
  if (!previous) return next;
  const before = new Map(previous.items.map(item => [item.id, item]));
  const items = next.items.map(item => {
    const prior = before.get(item.id);
    if (!prior) return item;
    const downgrade = TERMINAL.has(prior.status) && !TERMINAL.has(item.status);
    return downgrade ? { ...item, status: prior.status } : item;
  });
  const seen = new Set(items.map(item => item.id));
  for (const item of previous.items) {
    if (seen.has(item.id) || !TERMINAL.has(item.status)) continue;
    if (items.length >= agentPlanMaxItems) break;
    items.push(item);
  }
  return { items };
}

/** 固定流水线的六关。工具名是服务端白名单里的原生命，不在这里另造。 */
const PIPELINE: ReadonlyArray<{ id: string; label: string; tools: readonly string[] }> = [
  { id: 'read', label: '读场地与资源', tools: ['get_scene', 'inspect_zone', 'get_outdoor_plan', 'search_resources', 'inspect_materials'] },
  { id: 'locate', label: '找可落点', tools: ['find_free_areas'] },
  { id: 'prepare', label: '试排与建模', tools: ['prepare_seating_candidate', 'prepare_shared_seating_candidate', 'create_parametric_model', 'start_lux3d_model', 'prepare_plan_zones', 'prepare_plan_facilities', 'prepare_plan_routes', 'prepare_plan_workers'] },
  { id: 'check', label: '检查方案', tools: ['validate_candidate', 'validate_plan_candidate'] },
  { id: 'submit', label: '交候选', tools: ['submit_candidates', 'submit_plan_candidates'] },
  { id: 'bom', label: '统计物料', tools: ['get_bom'] },
];

const PIPELINE_TOOLS = new Set(PIPELINE.flatMap(stage => stage.tools));

type ToolEvent = Pick<AgentRunEvent, 'seq' | 'tool' | 'stage' | 'outcome'>;

/**
 * 此刻仍开着的那个工具（已 started、还没有对应 finished）。
 * 同一种工具可以重复调用，所以按调用配对，而不是只看最后一次事件。
 */
export function runningTool(events: readonly ToolEvent[]): string | null {
  const open = new Map<string, number[]>();
  for (const event of events) {
    const stack = open.get(event.tool) ?? [];
    if (event.stage === 'started') stack.push(event.seq);
    else if (stack.length) stack.shift();
    open.set(event.tool, stack);
  }
  let latest: { tool: string; seq: number } | null = null;
  for (const [tool, seqs] of open) {
    for (const seq of seqs) if (!latest || seq > latest.seq) latest = { tool, seq };
  }
  return latest?.tool ?? null;
}

/** 这一趟是否走过本产品的布置流水线；纯检索/问答不该被套上六关清单。 */
function pipelineApplies(events: readonly ToolEvent[]): boolean {
  return events.some(event => PIPELINE_TOOLS.has(event.tool));
}

function pipelineRows(events: readonly ToolEvent[], running: string | null): RunChecklistRow[] {
  return PIPELINE.map(stage => {
    const own = events.filter(event => stage.tools.includes(event.tool));
    const finished = own.filter(event => event.stage === 'finished');
    const succeeded = finished.some(event => event.outcome === 'success');
    let status: RunChecklistStatus = 'pending';
    if (succeeded) status = 'done';
    else if (running && stage.tools.includes(running)) status = 'doing';
    else if (finished.some(event => event.outcome === 'failed')) status = 'failed';
    return { id: stage.id, label: stage.label, status };
  });
}

/**
 * 合成清单。模型给过清单就用模型那份，否则用流水线；两者都没有时返回 null，
 * 调用方只在有清单时渲染进度条——不画一个空的 0/0。
 */
export function buildRunChecklist(input: {
  plan: AgentPlan | null;
  events: readonly ToolEvent[];
  runningLabel: string | null;
}): RunChecklistView | null {
  const running = runningTool(input.events);
  const rows: RunChecklistRow[] = input.plan
    ? input.plan.items.map(item => ({ id: item.id, label: item.label, status: item.status }))
    : pipelineApplies(input.events)
      ? pipelineRows(input.events, running)
      : [];
  if (!rows.length) return null;
  const doing = rows.find(row => row.status === 'doing')?.label ?? null;
  // 清单里已经亮着当前项时不再单说一句，避免同一件事出现两次。
  const currentLabel = doing ? null : running ? input.runningLabel : null;
  return {
    source: input.plan ? 'plan' : 'pipeline',
    rows,
    done: rows.filter(row => row.status === 'done').length,
    total: rows.length,
    currentLabel,
  };
}
