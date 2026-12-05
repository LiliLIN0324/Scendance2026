import type { AgentWorkspaceView } from '../lib/agent-workspace-view';
import './agent-workspace.css';

/**
 * 项目偏好卡：只展示服务端已返回的偏好，不推断、不自动写入。
 *
 * - 两组都为空时不渲染；
 * - 没有删除回调时不放假按钮；
 * - “本次沿用”只在服务端/运行确实注入记忆时由上层置 true。
 */
export function AgentMemoryCard({ memory, onDelete }: {
  memory: AgentWorkspaceView['memory'];
  onDelete?: ((id: string) => void) | undefined;
}): JSX.Element | null {
  const groups = [
    { key: 'project' as const, label: '项目偏好', facts: memory.project },
    { key: 'studio' as const, label: '工作室默认', facts: memory.studio },
  ].filter(group => group.facts.length > 0);
  if (!groups.length) return null;
  const count = groups.reduce((total, group) => total + group.facts.length, 0);
  return (
    <details className="ap-workspace-memory">
      <summary>
        <span>项目偏好 · {count} 条</span>
        {memory.applied && <span className="ap-workspace-memory-applied">本次沿用</span>}
      </summary>
      {groups.map(group => (
        <section key={group.key} className="ap-workspace-memory-group" aria-label={group.label}>
          <p className="ap-workspace-memory-label">{group.label}</p>
          <ul>
            {group.facts.map(fact => (
              <li key={fact.id}>
                <span>{fact.text}</span>
                <span className="ap-workspace-memory-source">{fact.source === 'agent' ? '历史记录' : '你明确要求'}</span>
                {onDelete && <button type="button" className="ap-workspace-memory-delete" onClick={() => onDelete(fact.id)}>删除</button>}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </details>
  );
}
