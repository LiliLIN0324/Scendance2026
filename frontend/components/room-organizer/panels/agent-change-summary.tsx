import type { AgentWorkspaceView } from '../lib/agent-workspace-view';
import './agent-workspace.css';

/**
 * 改动摘要只报真实 diff：新增 / 删除 / 移动 / 替换。
 *
 * 没有 base/candidate 时由上层不渲染；这里不补零、不估算面积或金额。
 */
export function AgentChangeSummary({ change }: { change: AgentWorkspaceView['change'] }): JSX.Element | null {
  if (!change) return null;
  const parts = [
    change.added ? `新增 ${change.added}` : null,
    change.removed ? `删除 ${change.removed}` : null,
    change.moved ? `移动 ${change.moved}` : null,
    change.replaced ? `替换 ${change.replaced}` : null,
  ].filter((value): value is string => Boolean(value));
  if (!parts.length) return null;
  return (
    <div className="ap-workspace-change" role="status" aria-label="这版改动">
      <span className="ap-workspace-change-title">这版改动</span>
      <span>{parts.join(' · ')}</span>
    </div>
  );
}
