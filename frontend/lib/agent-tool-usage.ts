import { agentEventTools, type AgentEventTool } from '../../supabase/functions/_shared/agent-events';
import type { AgentRunEvent } from './agent-run-events';

/**
 * 工具目录与本次用量。
 *
 * 为什么要这张表：运行过程是一串按时间排的回执，答的是「刚做了什么」；
 * 「有哪些工具、各用了几次」是另一个问题，需要按工具聚合，并且把没用过的也列出来
 * ——那才是「让人知道有什么工具」。
 *
 * 两条边界：
 * - 目录只写工具是什么，不承诺它此刻一定开放（场地检索、网页、生成都按配置与场景开关）。
 * - 次数只数真实事件。没发生就是 0，不是「可能用过」；也不出现任何金额或积分。
 */

export type ToolGroupId = 'venue' | 'layout' | 'material' | 'review' | 'outdoor';

export interface ToolGroup {
  id: ToolGroupId;
  label: string;
}

export const TOOL_GROUPS: readonly ToolGroup[] = [
  { id: 'venue', label: '场地与资料' },
  { id: 'layout', label: '落点与试排' },
  { id: 'material', label: '模型与物料' },
  { id: 'review', label: '检查与提交' },
  { id: 'outdoor', label: '户外平面' },
];

export interface ToolCatalogEntry {
  tool: AgentEventTool;
  label: string;
  group: ToolGroupId;
  /** 悬停提示：一句话说清这个工具干什么，不进正文。 */
  hint: string;
}

export const TOOL_CATALOG: readonly ToolCatalogEntry[] = [
  { tool: 'get_scene', label: '读取场景', group: 'venue', hint: '读当前草稿与选中物件' },
  { tool: 'inspect_zone', label: '查看局部区域', group: 'venue', hint: '读一块矩形场地的现状' },
  { tool: 'search_places', label: '查询地点', group: 'venue', hint: '查地点名称与坐标' },
  { tool: 'search_web', label: '检索网页', group: 'venue', hint: '检索公开网页' },
  { tool: 'fetch_page', label: '读取网页来源', group: 'venue', hint: '读已检索页面正文' },

  { tool: 'find_free_areas', label: '寻找可用位置', group: 'layout', hint: '找放得下的落点' },
  { tool: 'prepare_seating_candidate', label: '试排课桌椅', group: 'layout', hint: '在草稿上试排桌椅' },
  { tool: 'prepare_shared_seating_candidate', label: '试排双人桌椅', group: 'layout', hint: '按两人一桌试排' },

  { tool: 'search_resources', label: '查找物料', group: 'material', hint: '查可用的数字模型' },
  { tool: 'inspect_materials', label: '查看材质', group: 'material', hint: '读模型的材质槽' },
  { tool: 'customize_material', label: '调整材质', group: 'material', hint: '生成材质副本' },
  { tool: 'create_parametric_model', label: '创建参数化模型', group: 'material', hint: '建桌、椅、柜台等模型' },
  { tool: 'start_lux3d_model', label: '提交模型生成任务', group: 'material', hint: '准备定制生成需求' },
  { tool: 'get_bom', label: '统计物料', group: 'material', hint: '按当前草稿统计物料' },

  { tool: 'validate_candidate', label: '检查候选', group: 'review', hint: '试算候选并给结论' },
  { tool: 'submit_candidates', label: '提交候选', group: 'review', hint: '交 1–3 个方案' },

  { tool: 'get_outdoor_plan', label: '读取户外平面', group: 'outdoor', hint: '读本次户外草稿' },
  { tool: 'prepare_plan_zones', label: '新增分区', group: 'outdoor', hint: '在户外草稿上试算分区' },
  { tool: 'prepare_plan_facilities', label: '新增设施', group: 'outdoor', hint: '试算设施批次' },
  { tool: 'prepare_plan_routes', label: '新增动线', group: 'outdoor', hint: '试算出入口与动线' },
  { tool: 'prepare_plan_workers', label: '新增人员点位', group: 'outdoor', hint: '试算人员点位' },
  { tool: 'validate_plan_candidate', label: '检查户外方案', group: 'outdoor', hint: '复核户外候选' },
  { tool: 'submit_plan_candidates', label: '提交户外候选', group: 'outdoor', hint: '交 1–3 个户外方案' },
];

const BY_TOOL = new Map(TOOL_CATALOG.map(entry => [entry.tool, entry]));

/** 目录里的中文名；目录没收录时退回账本自己的标签，不编一个名字。 */
export function toolLabel(tool: string): string {
  return BY_TOOL.get(tool as AgentEventTool)?.label ?? tool;
}

export interface ToolUsageRow extends ToolCatalogEntry {
  /** 本次发起次数；等于 0 表示这次没用过。 */
  calls: number;
  failed: number;
  running: number;
}

export interface ToolUsageSummary {
  /** 本次发起的工具调用总次数。 */
  calls: number;
  /** 本次真正用到的工具种数。 */
  kinds: number;
  /** 整张目录，含本次没用过的项（calls=0）。 */
  rows: ToolUsageRow[];
}

type UsageEvent = Pick<AgentRunEvent, 'tool' | 'stage' | 'outcome'>;

/**
 * 按工具聚合。一次调用 = 一条 started 帧；finished 只用来记失败与收尾，
 * 不重复计次——否则「跑了几次」会变成「发了几条事件」。
 */
export function summarizeToolUsage(events: readonly UsageEvent[]): ToolUsageSummary {
  const counts = new Map<string, { calls: number; failed: number; running: number }>();
  let calls = 0;
  for (const event of events) {
    const entry = counts.get(event.tool) ?? { calls: 0, failed: 0, running: 0 };
    if (event.stage === 'started') {
      entry.calls += 1;
      entry.running += 1;
      calls += 1;
    } else {
      if (entry.running > 0) entry.running -= 1;
      if (event.outcome === 'failed') entry.failed += 1;
    }
    counts.set(event.tool, entry);
  }
  const rows = TOOL_CATALOG.map(entry => ({ ...entry, ...(counts.get(entry.tool) ?? { calls: 0, failed: 0, running: 0 }) }));
  return { calls, kinds: rows.filter(row => row.calls > 0).length, rows };
}

/** 供测试与目录守卫使用：目录必须与共享白名单一一对应，新增工具不许默默漏掉。 */
export const CATALOG_TOOLS: readonly AgentEventTool[] = TOOL_CATALOG.map(entry => entry.tool);
export const WHITELIST_TOOLS: readonly AgentEventTool[] = agentEventTools;
