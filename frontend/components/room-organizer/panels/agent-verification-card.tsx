import type { AgentWorkspaceView } from '../lib/agent-workspace-view';
import './agent-verification-card.css';

/**
 * 检查结果卡：把后端真实返回的 warnings 与“没有逐条通过数据”分开摆。
 *
 * 口径：
 * - 只有 warnings 才进「需注意」，没有通过项就明写“未核验”，绝不写“全部通过”；
 * - 没有 attention 且没有 unknown 时整卡不渲染；
 * - code 只作为弱化的检查项标识，不替它编中文规则名；
 * - 纯展示，不发请求、不读 store。
 */

const ATTENTION_TITLE = '需注意';
const UNKNOWN_TITLE = '未核验';
const PASSED_TITLE = '通过';

export function AgentVerificationCard({ checks }: { checks: AgentWorkspaceView['checks'] }): JSX.Element | null {
  const attention = checks?.attention ?? [];
  const unknown = checks?.unknown ?? [];
  const passed = checks?.passed ?? [];
  if (!attention.length && !unknown.length) return null;
  const count = [attention.length ? `${ATTENTION_TITLE} ${attention.length}` : null, unknown.length ? `${UNKNOWN_TITLE} ${unknown.length}` : null]
    .filter(Boolean)
    .join(' · ');
  return <section className="ap-card avc-card" aria-label="检查结果">
    <div className="ap-card-head">
      <strong>检查结果</strong>
      <span>{count}</span>
    </div>
    {attention.length > 0 && <section className="avc-group" aria-label={ATTENTION_TITLE}>
      <p className="avc-group-title">{ATTENTION_TITLE}</p>
      <ul className="avc-list">
        {attention.map(check => <li key={check.id} className="avc-item" data-status="attention">
          <span className="avc-item-main">{check.label}</span>
          {check.detail && <span className="avc-item-detail">{check.detail}</span>}
          {check.code && <span className="avc-code">{check.code}</span>}
        </li>)}
      </ul>
    </section>}
    {unknown.length > 0 && <section className="avc-group" aria-label={UNKNOWN_TITLE}>
      <p className="avc-group-title">{UNKNOWN_TITLE}</p>
      <ul className="avc-list">
        {unknown.map(check => <li key={check.id} className="avc-item" data-status="unknown">
          <span className="avc-item-main">{check.label}</span>
          {check.detail && <span className="avc-item-detail">{check.detail}</span>}
          {check.code && <span className="avc-code">{check.code}</span>}
        </li>)}
      </ul>
    </section>}
    {passed.length > 0 && <details className="avc-passed">
      <summary>{PASSED_TITLE} · {passed.length}</summary>
      <ul className="avc-list">
        {passed.map(check => <li key={check.id} className="avc-item" data-status="passed">
          <span className="avc-item-main">{check.label}</span>
          {check.detail && <span className="avc-item-detail">{check.detail}</span>}
        </li>)}
      </ul>
    </details>}
  </section>;
}
