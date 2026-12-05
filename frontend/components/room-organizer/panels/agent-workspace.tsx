import { AgentRunPanel, useAgentRun } from './agent-run-panel';
import type { AgentRunScope } from './agent-chat-store';
import { AgentSiteReadCard } from './agent-site-read-card';
import { AgentVerificationCard } from './agent-verification-card';
import { AgentChangeSummary } from './agent-change-summary';
import { AgentMemoryCard } from './agent-memory-card';
import {
  buildAgentWorkspaceView,
  type WorkspaceMemory,
  type WorkspaceProposal,
  type WorkspaceSiteRead,
} from '../lib/agent-workspace-view';
import { usePlaceMemoryFacts } from '../lib/agent-place-memory';
import './agent-workspace.css';

/**
 * Agent 工作台外壳：先给“我看到了什么”，再给“我做了什么、检查了什么”。
 *
 * 所有数据都来自调用方已经拿到的真实回执；没有 proposal / site / memory 时
 * 对应卡片不渲染，不摆空卡、不补默认值。步骤区仍交给 AgentRunPanel，
 * 避免这里再长出一套状态机。
 */
export function AgentWorkspace({
  scope = 'layout',
  proposal = null,
  site = null,
  memory = null,
  placeName = null,
  controls = true,
  steerInputId,
  onRestoreStart,
  onDeleteMemory,
}: {
  scope?: AgentRunScope;
  proposal?: WorkspaceProposal | null;
  site?: WorkspaceSiteRead | null;
  memory?: WorkspaceMemory | null;
  /** 已确认的场地名；有名字才去 Supabase place_shapes 读，失败不阻塞面板。 */
  placeName?: string | null;
  controls?: boolean;
  steerInputId?: string | undefined;
  onRestoreStart?: (() => boolean) | undefined;
  onDeleteMemory?: ((id: string) => void) | undefined;
}): JSX.Element {
  const run = useAgentRun();
  const placeFacts = usePlaceMemoryFacts(placeName);
  const mergedSite = {
    confirmed: [...(site?.confirmed ?? []), ...placeFacts],
    inferred: site?.inferred ?? [],
    unknown: site?.unknown ?? [],
  };
  const view = buildAgentWorkspaceView({ run, proposal, site: mergedSite, memory });
  return <div className="ap-workspace">
    <AgentSiteReadCard site={view.site}/>
    <AgentRunPanel
      scope={scope}
      controls={controls}
      {...(steerInputId ? { steerInputId } : {})}
      {...(onRestoreStart ? { onRestoreStart } : {})}
    />
    <AgentChangeSummary change={view.change}/>
    {proposal && <AgentVerificationCard checks={view.checks}/>}
    <AgentMemoryCard memory={view.memory} {...(onDeleteMemory ? { onDelete: onDeleteMemory } : {})}/>
  </div>;
}
