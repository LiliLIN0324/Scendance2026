'use client';

/**
 * AgentRunPanel —— 生成运行态面板（可复用）。
 *
 * 第 8 批前端接线的共用件：谁在跑生成，谁就把这块面板挂上。
 *
 * 内容口径（对应路线书 Y3/Y4/Y5/Y6 + X8）：
 * - 头部主标题是**阶段**（"第 2/4 阶段 · 定落点"）——云端给的真值，回答"在干什么"；
 *   拿不到阶段就不显示阶段，不拿轮数顶替。
 * - 副行是预算读数（第 N 轮）；已用时只在头部计时器出现一次；
 * - 步骤流默认只显示最后 3 步，可「共 N 步，展开全部」；
 * - 每一步一行：中文步骤名 + 单步耗时，写入步带品牌绿左边框；
 * - 空结果回执卡：本轮既没给出候选也没改动画布时必须出声，不许沉默结束；
 * - 运行条三控件：跑完这步停 / 停止 / 为下一步加备注。
 * - 「停止」就地弹确认行（要停止这项工作吗？/ 取消 / 停止），不调 window.confirm；
 *   Escape 或失焦即取消。
 * - 运行结束后当前卡收进「过往任务 N ⌄」折叠行；下一次新运行再展开在折叠区之上。
 *   归档只活在组件内存里（最近 5 条），不写库、不碰后端。
 *
 * 数据全部来自 {@link agent-chat-store} 的运行时账本；本组件只读账本、
 * 不产生数据。生产者是谁由调用方决定（活动脸接云端 AgentRun）。
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import {Box, ClipboardCheck, Map, MapPin, ShieldCheck, Sparkles} from '@/components/solid-icons';
import { detectStall, type StallResult, type StallSnapshot } from '@/lib/stall-detect';
import { buildRunChecklist, runningTool, type RunChecklistStatus } from '@/lib/agent-run-plan';
import { TOOL_GROUPS, summarizeToolUsage, toolLabel } from '@/lib/agent-tool-usage';
import { phaseLabel } from '../../../../supabase/functions/_shared/agent-progress';
import type { AgentPlan } from '../../../../supabase/functions/_shared/agent-events';
import {
  chineseToolLabel,
  dismissAgentEmptyReceipt,
  formatDurationClock,
  getAgentRun,
  isWriteTool,
  parseAgentThoughtSections,
  requestAgentStop,
  subscribeAgentRun,
  type AgentRunScope,
  type AgentRunState,
  type AgentStepLogEntry,
} from './agent-chat-store';
import { getAgentDecisions, subscribeAgentDecisions, type AgentDecision } from './agent-decision-log';

/**
 * 唯一停止入口（P3-R5）：只写账本上的停止请求，不自己 abort 任何 job。
 * 云端收尾与本机工作流各自订阅同一本账本，所以点一次两边都停；
 * 面板再单独 abort 本地任务就是第二套停止语义，正是这次要合掉的东西。
 */
function stopAgentRun(): void {
  requestAgentStop();
}


/** 停滞侦测的采样间隔：与云端轮询（2s）同频。 */
const STALL_SAMPLE_MS = 2000;

/** 归档列表最多留几条。 */
const ARCHIVE_LIMIT = 5;

// 只展示服务端已知进度句，不把模型文本、工具参数或用户输入当成执行记录。
const LAYOUT_PROGRESS = new Set([
  '等待开始','正在读取当前场景','正在检索模型资源','正在查询地点','正在读取局部平面','正在搜索可落点',
  '正在试排课桌椅','正在试排双人课桌椅','正在创建参数化模型','正在读取模型材质','正在创建材质副本',
  '正在检查方案','正在整理候选方案','正在统计物料清单','正在提交 Lux3D 生成任务',
  '已保存通过检查的候选方案','方案已准备好','执行已中断，保留有效结果','执行中断，原场景与有效方案已保留','已取消','正在更新任务清单',
]);
function visibleProgress(value:string,scope:AgentRunScope):string {
  if(scope!=='layout')return chineseToolLabel(value);
  if(LAYOUT_PROGRESS.has(value)||/^第 [1-4]\/4 阶段 · (看现状|定落点|出方案|交付) · 第 [1-6]\/6 轮$/.test(value)||/^兼容模式生成方案（[12]\/2）$/.test(value))return value;
  return '正在处理任务';
}
// 工具中文名收在 @/lib/agent-tool-usage 的目录里（含户外工具），这里只保留分类与图标。
function toolCategory(tool:string):'venue'|'material'|'position'|'check'|'candidate'|'generation' {
  if(['get_scene','inspect_zone','search_places','search_web','fetch_page'].includes(tool))return 'venue';
  if(['search_resources','inspect_materials','customize_material','get_bom'].includes(tool))return 'material';
  if(['find_free_areas','prepare_seating_candidate','prepare_shared_seating_candidate'].includes(tool))return 'position';
  if(tool==='validate_candidate')return 'check';
  if(tool==='submit_candidates')return 'candidate';
  return 'generation';
}
const CATEGORY_ICONS={venue:MapPin,material:Box,position:Map,check:ShieldCheck,candidate:ClipboardCheck,generation:Sparkles};
const LOCAL_STEP_LABEL: Record<string, string> = {
  select_furnishing: '选择桌椅',
  local_preview: '出预览',
  local_validate: '核对重叠',
  local_revise: '修改布置',
  local_confirm: '确认布置',
  local_applied: '已落画布',
};
function localStepStatus(outcome: 'running' | 'done' | 'error' | undefined): string | null {
  if (outcome === 'running') return '进行中';
  if (outcome === 'done') return '已完成';
  if (outcome === 'error') return '未完成';
  return null;
}
function eventStatus(stage:'started'|'finished',outcome:'success'|'failed'|'unknown'|null):string {
  if(stage==='started')return '已发起';
  if(outcome==='success')return '已返回结果';
  if(outcome==='failed')return '未完成';
  return '结果待核对';
}

/** 放置/写入类工具：标题后可挂「N 个物品」数量胶囊；itemCount 由账本给，缺省不渲染、不编数。 */
const PLACEMENT_TOOLS = new Set([
  'prepare_seating_candidate','prepare_shared_seating_candidate','create_parametric_model',
]);
/**
 * 影响量胶囊的适用面：所有会写画布的工具 + 放置类。
 * 对标谷地工坊每一步的「78 个物品」——用户靠这个数自行判断这一步多重，
 * 而不是等跑完了才知道改了多少。
 */
function showsImpactCount(tool: string): boolean {
  return isWriteTool(tool) || PLACEMENT_TOOLS.has(tool);
}
function isPlacementTool(tool: string): boolean {
  return showsImpactCount(tool);
}

/** 流水行右侧结果标记：进行中转圈 / 成功绿勾 / 失败红叉 / 待核对中性点。 */
type RowResult = 'running' | 'success' | 'failed' | 'neutral';

function eventRowResult(event: { stage: 'started'|'finished'; outcome: 'success'|'failed'|'unknown'|null }): RowResult {
  if (event.stage === 'started' && event.outcome === null) return 'running';
  if (event.outcome === 'failed') return 'failed';
  if (event.outcome === 'success') return 'success';
  return 'neutral';
}

function stepRowResult(outcome: 'running'|'done'|'error'|undefined): RowResult {
  if (outcome === 'running') return 'running';
  if (outcome === 'error') return 'failed';
  if (outcome === 'done') return 'success';
  return 'neutral';
}

const RESULT_MARK: Record<RowResult, string> = { running: '…', success: '✓', failed: '×', neutral: '·' };

function RunToolUsage({ events }: { events: AgentRunState['eventLog'] }): JSX.Element | null {
  const summary = useMemo(() => summarizeToolUsage(events), [events]);
  const [open, setOpen] = useState(false);
  if (!events.length) return null;
  return (
    <div className="ap-usage">
      <button type="button" aria-expanded={open} className="ap-usage-toggle" onClick={() => setOpen(value => !value)}>
        <span className="ap-usage-title">场景工具</span>
        <span className="ap-usage-count">{summary.calls} 次 · {summary.kinds} 种</span>
        <span aria-hidden="true" className="ap-usage-chevron">{open ? '⌃' : '⌄'}</span>
      </button>
      {open && (
        <div className="ap-usage-body">
          {/* 口径说明只放在展开区：收起时不留常驻小字，标题里的「场景工具」已经限定范围。 */}
          <p className="ap-usage-note">只统计读写场景的工具；更新任务清单那一步不计入。</p>
          {TOOL_GROUPS.map(group => {
            const rows = summary.rows.filter(row => row.group === group.id);
            if (!rows.length) return null;
            return (
              <div key={group.id} className="ap-usage-group">
                <span className="ap-usage-group-title">{group.label}</span>
                <ul className="ap-usage-list">
                  {rows.map(row => (
                    <li key={row.tool} className="ap-usage-row" data-used={row.calls > 0 ? 'true' : 'false'} title={row.hint}>
                      <span className="ap-usage-name">{row.label}</span>
                      {row.failed > 0 && <span className="ap-usage-fail">{row.failed} 次失败</span>}
                      {row.running > 0 && <span className="ap-usage-live">进行中</span>}
                      <span className="ap-usage-times">×{row.calls}</span>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

const TASK_MARK: Record<RunChecklistStatus, string> = { pending: '○', doing: '', done: '✓', failed: '×', skipped: '—' };

/**
 * 任务清单卡：当前动作 + 进度读数 + 逐项状态。
 *
 * 数据只来自两处：模型交的清单（plan 帧）或本产品固定流水线点亮的真实工具事件。
 * 没有清单就不渲染——不画 0/0，也不自己编一项。
 * 清单里已高亮当前项时，不再另起一行「当前动作」，同一句不出现两次。
 */
function RunTaskProgress({ plan, events, running, runningLabel }: {
  plan: AgentPlan | null;
  events: AgentRunState['eventLog'];
  running: boolean;
  runningLabel: string | null;
}): JSX.Element | null {
  const view = buildRunChecklist({ plan, events, runningLabel });
  // 跑着展开、跑完自动收成一行摘要；用户在某一趟里手动点开后，不会被同一趟的清单更新顶回去，
  // 下一趟开跑时重新展开。
  const [open, setOpen] = useState(running);
  useEffect(() => { setOpen(running); }, [running]);
  if (!view) return null;
  const percent = view.total ? Math.round((view.done / view.total) * 100) : 0;
  const pending = view.total - view.done;
  return (
    <div className="ap-task" data-open={open ? 'true' : 'false'}>
      <button type="button" aria-expanded={open} className="ap-task-toggle" onClick={() => setOpen(value => !value)}>
        <span className="ap-task-title">任务进度</span>
        <span className="ap-task-count">{view.done}/{view.total}</span>
        {!open && running && view.currentLabel && <span className="ap-task-inline">· {view.currentLabel}</span>}
        {!open && !running && pending > 0 && <span className="ap-task-inline">· 还差 {pending} 项</span>}
        <span aria-hidden="true" className="ap-task-chevron">{open ? '⌃' : '⌄'}</span>
      </button>
      {open && running && view.currentLabel && (
        <div role="status" className="ap-task-now">
          <i className="ap-task-spin" aria-hidden="true" />
          <span className="ap-task-now-label">当前动作</span>
          <strong>{view.currentLabel}</strong>
        </div>
      )}
      {open && (
        <>
          <div role="progressbar" aria-label="任务进度" aria-valuemin={0} aria-valuemax={view.total} aria-valuenow={view.done} className="ap-task-bar">
            <i style={{ width: `${percent}%` }} />
          </div>
          <ol className="ap-task-list">
            {view.rows.map(row => (
              <li key={row.id} aria-current={row.status === 'doing' ? 'step' : undefined} className="ap-task-row" data-status={row.status}>
                <span aria-hidden="true" className="ap-task-mark">
                  {row.status === 'doing' ? <i className="ap-task-spin" /> : TASK_MARK[row.status]}
                </span>
                <span className="ap-task-label">{row.label}</span>
                {row.status === 'skipped' && <span className="ap-task-note">跳过</span>}
                {row.status === 'failed' && <span className="ap-task-note">未通过</span>}
              </li>
            ))}
          </ol>
        </>
      )}
    </div>
  );
}

/** 归档的一次完成运行：快照进组件内存，不写库。 */
interface ArchivedRun {
  id: number;
  phase: AgentRunState['phase'];
  thoughtCount: number;
  thoughts: AgentRunState['thoughts'];
  stepLog: AgentStepLogEntry[];
  eventLog: AgentRunState['eventLog'];
  plan: AgentPlan | null;
}

/** 订阅决策留痕（你批准了 / 你拒绝了）——拒绝不是弹窗，是对话里的一行事实。 */
export function useAgentDecisions(): AgentDecision[] {
  const [decisions, setDecisions] = useState<AgentDecision[]>(getAgentDecisions);
  useEffect(() => subscribeAgentDecisions(() => setDecisions(getAgentDecisions())), []);
  return decisions;
}

/** 订阅运行时账本。 */
export function useAgentRun(): AgentRunState {
  const [run, setRun] = useState(getAgentRun);
  useEffect(() => subscribeAgentRun(() => setRun(getAgentRun())), []);
  return run;
}

/** 1s 心跳：驱动头部「已用时」和当前步进行中那一格。 */
function useNowMs(running: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [running]);
  return running ? now : 0;
}

/**
 * 停滞侦测：运行期间每 2s 采样一次进度快照（与云端轮询同频），交给纯函数
 * detectStall 判断「是否在同一处打转」。停止或开新一轮时重置历史。
 *
 * 云端只在进度真的变时才发一次账本更新，没变化就不发——所以这里不能靠订阅
 * 事件数「没变化」，得自己按心跳采样，把「没变化」也记下来。
 */
function useStall(run: AgentRunState): StallResult {
  const historyRef = useRef<StallSnapshot[]>([]);
  const [stall, setStall] = useState<StallResult>({ stalled: false });

  useEffect(() => {
    historyRef.current = [];
    if (!run.isRunning) {
      setStall({ stalled: false });
      return;
    }

    const sample = (): void => {
      const current = getAgentRun();
      const snapshot: StallSnapshot = {
        round: current.thoughtCount,
        // 前端没有真正的「改动格数」，用步骤数代理：它单调递增，能反映有没有继续往前走。
        changedCells: current.stepLog.length + current.eventLog.length,
        ts: Date.now(),
      };
      if (current.phase) snapshot.phase = current.phase;
      historyRef.current.push(snapshot);
      setStall(detectStall(historyRef.current));
    };

    sample();
    const timer = window.setInterval(sample, STALL_SAMPLE_MS);
    return () => window.clearInterval(timer);
  }, [run.isRunning, run.startedAt]);

  return stall;
}

/**
 * 逐轮可见自述（思考记录）。折叠区默认跟随运行态展开，跑完收起。
 *
 * 这里只展示云端归一化、截断后的模型可见自述；不展示、也无从展示服务商原始推理。
 * 空数组时整块不渲染，不给「暂无」占位。
 */
function RunThoughtList({ thoughts, running }: { thoughts: AgentRunState['thoughts']; running: boolean }): JSX.Element | null {
  const [open, setOpen] = useState(running);
  useEffect(() => { setOpen(running); }, [running]);
  if (!thoughts.length) return null;
  const first = thoughts[0]!.at;
  return (
    <details className="ap-run-thoughts" open={open} onToggle={event => setOpen(event.currentTarget.open)}>
      <summary className="ap-run-thoughts-summary">思考记录 · {thoughts.length} 条</summary>
      <ol className="ap-run-thought-list">
        {thoughts.map(item => {
          // 计划 / 下一步 / 为什么 是模型自己写的可见说明；没有这三段就按原文渲染。
          const sections = parseAgentThoughtSections(item.text);
          const structured = sections.plan || sections.next || sections.why;
          return (
            <li key={`${item.round}-${item.at}`} className="ap-run-thought">
              <span className="ap-run-thought-round">第 {item.round} 轮</span>
              <time className="ap-run-thought-time" dateTime={new Date(item.at).toISOString()}>{formatDurationClock(item.at - first)}</time>
              {structured ? (
                <div className="ap-run-thought-text" style={{ display: 'grid', gap: 2 }}>
                  {sections.rest && <p style={{ margin: 0 }}>{sections.rest}</p>}
                  {sections.plan && <p style={{ margin: 0 }}><strong>计划：</strong>{sections.plan}</p>}
                  {sections.next && <p style={{ margin: 0 }}><strong>下一步：</strong>{sections.next}</p>}
                  {sections.why && <p style={{ margin: 0 }}><strong>为什么：</strong>{sections.why}</p>}
                </div>
              ) : <p className="ap-run-thought-text">{item.text}</p>}
            </li>
          );
        })}
      </ol>
    </details>
  );
}

/**
 * 渲染一次运行（当前或归档）的执行过程列表。抽出复用，避免当前卡和归档卡两套写法漂移。
 */
function RunProcessList({ entry, scope }: { entry: Pick<AgentRunState,'stepLog'|'eventLog'>, scope: AgentRunScope }): JSX.Element {
  const hasEvents = entry.eventLog.length > 0;
  return (
    <>
      <ol aria-label="执行过程" className="ap-run-list">
        {hasEvents ? entry.eventLog.map(event => {
          const category=toolCategory(event.tool),Icon=CATEGORY_ICONS[category];
          const result=eventRowResult(event);
          return <li key={event.seq} data-tool-category={category} className="ap-run-row" data-pending={result==='running'?'true':undefined}>
            <Icon size={15} aria-hidden="true" style={{color:'var(--wk-green)'}}/>
            <span>{toolLabel(event.tool)}</span>
            <span className="ap-run-status"> · {eventStatus(event.stage,event.outcome)}</span>
            <span className="ap-run-tick" data-result={result} aria-hidden="true">{RESULT_MARK[result]}</span>
          </li>;
        }):entry.stepLog.map((step, index) => {
          const localName = LOCAL_STEP_LABEL[step.toolName];
          const localStatus = localName ? localStepStatus(step.outcome) : null;
          if (localName && localStatus) {
            const result=stepRowResult(step.outcome);
            return <li key={`${step.toolName}-${step.startedAt}-${index}`} className="ap-run-row" data-pending={result==='running'?'true':undefined}>
              <span>{localName}</span><span className="ap-run-status"> · {localStatus}</span>
              {step.outcome === 'error' && step.thought ? <span className="ap-run-status"> · {step.thought}</span> : null}
              <span className="ap-run-tick" data-result={result} aria-hidden="true">{RESULT_MARK[result]}</span>
            </li>;
          }
          const write = isWriteTool(step.toolName);
          const result=stepRowResult(step.outcome);
          return (
            <li
              key={`${step.toolName}-${step.startedAt}-${index}`}
              className="ap-run-row"
              data-kind={write?'write':undefined}
              data-pending={result==='running'?'true':undefined}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <span>已观察到：</span><span style={{ fontWeight: write ? 600 : 400 }}>{visibleProgress(step.toolName,scope)}</span>
                {isPlacementTool(step.toolName) && typeof step.itemCount === 'number' && (
                  <span className="ap-run-count-pill">{step.itemCount} 个物品</span>
                )}
                {typeof step.durationMs === 'number' && step.durationMs > 0 && (
                  <span className="ap-run-status">· {formatDurationClock(step.durationMs)}</span>
                )}
              </div>
              <span className="ap-run-tick" data-result={result} aria-hidden="true">{RESULT_MARK[result]}</span>
            </li>
          );
        })}
      </ol>
    </>
  );
}

/**
 * 运行时面板。账本里没有真实运行时（没在跑、也没跑过）时返回 null，
 * 让调用方回退到自己的占位形态（本机规则模式那套写死的步骤）。
 *
 * `scope` 决定看哪张脸的账；`controls` 决定要不要挂运行条三控件——
 * 三控件里的「跑完这步停」「为下一步加备注」要后端支持「运行中插话」才
 * 能真生效，没有那条通道就别挂上去冒充能用。
 */
export function AgentRunPanel({ scope = 'layout', controls = true, steerInputId, onRestoreStart }: { scope?: AgentRunScope; controls?: boolean; steerInputId?: string; /** 收尾卡「还原到本轮开始」：调用方持有开跑前快照，返回是否真的还原了。 */ onRestoreStart?: (() => boolean) | undefined } = {}): JSX.Element | null {
  const run = useAgentRun();
  const now = useNowMs(run.isRunning);
  const stall = useStall(run);
  const decisions = useAgentDecisions();
  const [expandedAll, setExpandedAll] = useState(false);
  const [showProcess, setShowProcess] = useState(true);

  // —— 任务 2：过往任务归档折叠区（仅组件内存）——
  const [archive, setArchive] = useState<ArchivedRun[]>([]);
  const [currentArchived, setCurrentArchived] = useState(false);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const wasRunningRef = useRef(run.isRunning);

  // —— 任务 3：已送达备注 / 未完成步骤的聚合回折条 ——
  const [aggregateOpen, setAggregateOpen] = useState(false);

  // 跑结束的瞬间把当前 run 快照进归档列表，并把当前卡标成「已归档」。
  // 新一轮开始时清掉这个标记（新 run 自然展开在折叠区之上）。
  useEffect(() => {
    const wasRunning = wasRunningRef.current;
    wasRunningRef.current = run.isRunning;

    if (wasRunning && !run.isRunning) {
      if (run.stepLog.length > 0 || run.eventLog.length > 0) {
        const snapshot: ArchivedRun = {
          id: run.startedAt || Date.now(),
          phase: run.phase,
          thoughtCount: run.thoughtCount,
          thoughts: run.thoughts,
          stepLog: run.stepLog,
          eventLog: run.eventLog,
          plan: run.plan,
        };
        setArchive(prev => [...prev, snapshot].slice(-ARCHIVE_LIMIT));
        setCurrentArchived(true);
      }
    }
    if (!wasRunning && run.isRunning) {
      setCurrentArchived(false);
    }
  }, [run.isRunning, run.startedAt, run.phase, run.thoughtCount, run.thoughts, run.stepLog, run.eventLog, run.plan]);

  const visibleSteps = useMemo(() => {
    if (expandedAll) return run.stepLog;
    return run.stepLog.slice(-3);
  }, [run.stepLog, expandedAll]);
  const visibleEvents=useMemo(()=>expandedAll?run.eventLog:run.eventLog.slice(-3),[run.eventLog,expandedAll]);

  // 账本里没有逐步批准/拒绝事件：聚合条只按现成维度数——已送达备注 + 未完成（failed/error）条目。
  const unresolvedCount = useMemo(() => {
    const failedEvents = run.eventLog.filter(e => e.outcome === 'failed').length;
    const failedSteps = run.stepLog.filter(s => s.outcome === 'error').length;
    return failedEvents + failedSteps;
  }, [run.eventLog, run.stepLog]);

  // 收尾卡保留改动数：只累加写入步账本给的 itemCount；取不到就不写具体数。
  const retainedCount = useMemo(
    () => run.stepLog.reduce((sum, s) => sum + (typeof s.itemCount === 'number' ? s.itemCount : 0), 0),
    [run.stepLog],
  );

  // 清单不自己编：模型给了清单就用它的，否则用固定流水线点亮的真实事件。
  // 当前在跑的工具名决定「当前动作」那一句，拿不到标签就不渲染那一行。
  const runningNow = runningTool(run.eventLog);
  const runningLabel = runningNow ? toolLabel(runningNow) : null;

  // 账本是四张脸共用的：只认自己那张脸的账，别把别的功能域的运行过程搬过来。
  if (run.scope !== scope) return null;
  // 既没在跑、也没有留下任何一步：这不是「运行态」，别占版面。
  if (!run.isRunning && run.stepLog.length === 0 && run.eventLog.length === 0 && run.thoughts.length === 0 && !run.emptyOutcome && archive.length === 0) return null;

  // 跑完后这一行仍要说清「这一趟用了多久」，所以结束时按当前时刻算总耗时。
  const elapsedMs = run.startedAt && run.isRunning ? Math.max(0,now-run.startedAt) : 0;

  // 当前卡要不要展开：运行中展开；已被归档折叠的那一趟不再以主卡出现。
  const showCurrentCard = (run.isRunning || run.stepLog.length > 0 || run.eventLog.length > 0 || run.thoughts.length > 0) && !currentArchived;

  // 停滞提示的入口：聚焦到父组件里那个已有的「运行中改道」输入框。面板自己
  // 不造新输入框——没有传 steerInputId 就只显示文字提示，不给按钮。
  const focusSteerInput = (): void => {
    if (!steerInputId) return;
    document.getElementById(steerInputId)?.focus();
  };

  return (
    <>
      {/* 空结果回执卡（X8）——不允许沉默结束。 */}
      {run.emptyOutcome && !run.isRunning && (
        <div role="status" className="ap-run ap-run-receipt">
          <strong className="ap-run-receipt-title">本次没有返回可用候选。</strong>
          <span className="ap-run-receipt-body">请查看任务提示，再决定是否调整需求。</span>
          <button type="button" className="ap-run-pill" onClick={dismissAgentEmptyReceipt}>知道了</button>
        </div>
      )}

      {/* 运行状态面板——真步骤时间线（Y3/Y4/Y5/Y6）。跑完后收进「过往任务」折叠行，
          策划师仍可展开回看这一趟到底走了哪几步。 */}
      {showCurrentCard && (
        <div aria-live="polite" className="ap-run">
          {/* 主标题是「推进到哪一段工作」，不是「第几次模型调用」。
              阶段是云端给的真值（run.phase）：刷新页面重新读档也接得上。
              拿不到就不写阶段——不拿轮数顶替，那会把机器账当成工作进度。 */}
          <div className="ap-run-head">
            <span className="ap-run-state" data-state={run.isRunning ? 'running' : 'stopped'}><i aria-hidden="true"/><span>{run.isRunning ? '正在处理' : '本次运行已结束'}</span></span>
            {run.phase && <span className="ap-run-phase">· 当前阶段：{phaseLabel(run.phase)}</span>}
            {run.isRunning && <span className="ap-run-timer">{formatDurationClock(elapsedMs)}</span>}
          </div>

          {/* 副行：预算读数。轮数在这里，不在主标题——它是真实的（6 轮硬上限），
              但它不回答「在干什么」。耗时只由头部计时器印一次，这里不再复述。
              还没跑完一轮时不印——「已进行 0 轮」是零值行，不是状态回执（§九 第 4 类）。 */}
          {run.thoughtCount > 0 && <div className="ap-run-meta">
            <span>已进行 {run.thoughtCount} 轮模型调用</span>
          </div>}

          {/* 任务清单（截图同款结构）：先给「此刻在做什么」，再给 N/M 与逐项状态。
              有清单时它就是这一趟的骨架；没有清单时整块不出现，不画空的 0/0。 */}
          <RunTaskProgress plan={run.plan} events={run.eventLog} running={run.isRunning} runningLabel={runningLabel} />
          {/* 工具目录与用量：答「有哪些工具、各用了几次」，只数真实事件，不含金额。 */}
          <RunToolUsage events={run.eventLog} />

          {/* 思考记录（折叠区）：跑着的时候边收到边上屏；跑完收起但仍可回看。 */}
          <RunThoughtList thoughts={run.thoughts} running={run.isRunning} />

          {/* 停滞提示（纯前端推断）：连续 N 次轮询进度毫无变化，就提醒用户「似乎在同一处
              打转」，并给一个去写改道备注的入口。进度一旦前进立即移除（detectStall 判的）。 */}
          {stall.stalled && (
            <div role="status" className="ap-run-stall">
              <strong>暂未收到新的进度。</strong>
              <span>任务可能仍在处理中。</span>
              {steerInputId && (
                <button type="button" className="ap-run-pill" onClick={focusSteerInput}>去写备注</button>
              )}
            </div>
          )}

          {/* 改道备注的去向：写进输入框不等于它已经在生效。送到服务端的那句会在
              下一轮思考之前被取走，所以这里分「已送达（等下一轮生效）」和「待送达」两截说。 */}
          {(run.steerDelivered > 0 || run.steerNotes.length > 0) && (
            <div className="ap-run-steer">
              {run.steerDelivered > 0 && <span>已送达 {run.steerDelivered} 条改道备注 · 下一轮思考前生效</span>}
              {run.steerNotes.length > 0 && (
                <span style={{ color: '#8a6d3b' }}>
                  {run.steerDelivered > 0 ? ' · ' : ''}还有 {run.steerNotes.length} 条待送达
                </span>
              )}
            </div>
          )}

          <button type="button" aria-expanded={showProcess} className="ap-run-rollup" onClick={()=>setShowProcess(value=>!value)}>
            {showProcess?'收起执行过程':'查看执行过程'}
          </button>
          {showProcess && <>
          <p className="ap-run-note">根据工具回执整理。</p>
          <RunProcessList entry={{ stepLog: visibleSteps, eventLog: visibleEvents }} scope={scope} />

          {(run.eventLog.length||run.stepLog.length) > 3 && (
            <button
              type="button"
              className="ap-run-rollup"
              onClick={() => setExpandedAll(v => !v)}
            >
              {expandedAll ? '收起' : `共观察到 ${run.eventLog.length||run.stepLog.length} 条，展开全部`}
            </button>
          )}

          {/* 已决策条目聚合回折条：账本没有逐步批准/拒绝事件，这里只按「已送达备注 / 未完成步骤」
              两个现成维度收成一行；无拒绝/未完成=绿，有未完成=粉。明细点开再看。 */}
          {(run.steerDelivered > 0 || unresolvedCount > 0) && (
            <div className="ap-run-aggregate" data-tone={unresolvedCount > 0 ? 'warn' : 'ok'}>
              <button
                type="button"
                aria-expanded={aggregateOpen}
                className="ap-run-aggregate-row"
                onClick={() => setAggregateOpen(v => !v)}
              >
                <span className="ap-run-aggregate-title">
                  {run.steerDelivered > 0 ? `${run.steerDelivered} 条备注已送达` : `${unresolvedCount} 步未完成`}
                </span>
                <span className="ap-run-aggregate-badge">{unresolvedCount > 0 ? '含未完成' : '全部已处理'}</span>
                <span className="ap-run-aggregate-chevron" aria-hidden="true">{aggregateOpen ? '⌃' : '⌄'}</span>
              </button>
              {aggregateOpen && (
                <ul className="ap-run-aggregate-body">
                  {run.steerDelivered > 0 && <li>已送达备注 {run.steerDelivered} 条 · 下一轮思考前生效</li>}
                  {run.steerNotes.length > 0 && <li>待送达备注 {run.steerNotes.length} 条</li>}
                  {unresolvedCount > 0 && <li>未完成步骤 {unresolvedCount} 条</li>}
                </ul>
              )}
            </div>
          )}
          </>}

          {/* 决策留痕：你批准过什么、拒绝过什么，就写在过程下面。
              拒绝不是错误弹窗，agent 会带着这个否决继续想办法，用户回头也看得见自己否过什么。 */}
          {decisions.length > 0 && (
            <ul aria-label="决策留痕" className="ap-run-decisions">
              {decisions.map((decision) => (
                <li key={decision.id} className="ap-run-decision" data-kind={decision.kind}>
                  {decision.kind === 'rejected' ? '你拒绝了' : '你批准了'} · {decision.label}
                  {decision.reason ? ` · ${decision.reason}` : ''}
                </li>
              ))}
            </ul>
          )}

          {/* 停止/结束后的人话收尾：保留改动数（取不到不写数）、未完成部分如实披露、
              「还原到本轮开始」一键写回开跑前快照（还原动作本身可 Ctrl+Z 撤销）。 */}
          {!run.isRunning && (run.stepLog.length > 0 || run.eventLog.length > 0) && (
            <div className="ap-run-wrapup">
              <p className="ap-run-wrapup-line">
                {retainedCount > 0 ? `地图上保留了 ${retainedCount} 处改动。` : '本轮没有在画布上留下改动。'}
              </p>
              {unresolvedCount > 0 && (
                <p className="ap-run-wrapup-line" data-tone="warn">有 {unresolvedCount} 步未能完成，列表里用 × 标出；已完成的部分不受影响。</p>
              )}
              {/* 2026-11-19 用户指令「太罗嗦」：常设的说教行撤掉——「停止时未完成的部分不会继续执行」
                  与「Ctrl+Z 是逐步撤销」是每次都一样的课文，只留事实行和还原动作。 */}
              {onRestoreStart && retainedCount > 0 && (
                <div className="ap-run-wrapup-actions">
                  <button type="button" className="ap-run-pill" onClick={onRestoreStart}>还原到本轮开始</button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* 过往任务归档折叠行：运行结束后当前卡收成这一行，N=已归档的完成运行条数。 */}
      {archive.length > 0 && (
        <div className="ap-archive">
          <button
            type="button"
            className="ap-archive-row"
            aria-expanded={archiveOpen}
            onClick={() => setArchiveOpen(v => !v)}
          >
            <span className="ap-archive-title">过往任务 {archive.length}</span>
            <span className="ap-archive-chevron" aria-hidden="true">{archiveOpen ? '⌃' : '⌄'}</span>
          </button>
          {archiveOpen && (
            <div className="ap-archive-body">
              {/* 图注只在这一段印一次；此前按归档条数各印一遍。 */}
              <p className="ap-run-note">根据工具回执整理。</p>
              {archive.map((item, idx) => (
                <div key={item.id} className="ap-archive-item">
                  <div className="ap-run-head">
                    <span className="ap-run-state" data-state="stopped"><i aria-hidden="true"/><span>本次运行已结束</span></span>
                    {item.phase && <span className="ap-run-phase">· 当前阶段：{phaseLabel(item.phase)}</span>}
                    {item.thoughtCount > 0 && <span className="ap-run-meta-inline">已进行 {item.thoughtCount} 轮模型调用</span>}
                  </div>
                  <RunThoughtList thoughts={item.thoughts} running={false} />
                  <RunTaskProgress plan={item.plan} events={item.eventLog} running={false} runningLabel={null} />
                  <RunProcessList entry={{ stepLog: item.stepLog, eventLog: item.eventLog }} scope={scope} />
                  {idx < archive.length - 1 && <div className="ap-archive-divider" aria-hidden="true" />}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 2026-11-19 用户指令：停止收敛成一个——不再弹「要停止这项工作吗？」确认行；
          紧急停止方块与「跑完这步停」一并撤掉。
          P3-R5：这里是全仓唯一停止入口；本机预览与云端 run 都从这本账本上读到停止请求。 */}
      {run.isRunning && controls && (
        <div role="group" aria-label="运行中控制" className="ap-run-controls">
          <button
            type="button"
            onClick={() => stopAgentRun()}
            disabled={run.stopRequested}
            className="ap-run-pill"
            data-stop="true"
            data-active={run.stopRequested ? 'false' : 'true'}
          >
            {run.stopRequested ? '正在收尾' : '停止'}
          </button>
        </div>
      )}
    </>
  );
}
