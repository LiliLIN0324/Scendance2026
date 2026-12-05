import type { AgentWorkspaceView, WorkspaceSiteFact } from '../lib/agent-workspace-view';
import './agent-site-read-card.css';

/**
 * 场地判读卡：只把 Agent 已有的场地事实按「已核对 / 我推断 / 还不知道」摆出来。
 *
 * 口径：
 * - 三段各管一件事，某段没有事实就整段不渲染，不写「暂无」占位；
 * - 每条只有 label、value，有来源才挂来源 chip；不印置信度百分比（没有真值就不编）；
 * - 默认紧凑：某段超过 {@link COMPACT_LIMIT} 条时收进原生 details，summary 带该段总数；
 * - 纯展示：只吃 `AgentWorkspaceView['site']`，不发请求、不读 store、不写外部状态。
 *
 * 折叠用原生 details，不需要状态，因此本文件不加 `'use client'`。
 */

interface Props {
  site: AgentWorkspaceView['site'];
}

/** 一段里最多平铺几条；再多就折叠，避免小卡被事实列表顶长。 */
const COMPACT_LIMIT = 5;

const GROUPS = [
  { key: 'confirmed', title: '已核对' },
  { key: 'inferred', title: '我推断' },
  { key: 'unknown', title: '还不知道' },
] as const;

/**
 * 只保留能成行的条目：label / value 都是非空文本。
 * 缺字段不补零、不填「未知」，那一行直接不出现。
 */
function visibleFacts(list: readonly WorkspaceSiteFact[] | null | undefined): WorkspaceSiteFact[] {
  if (!Array.isArray(list)) return [];
  const rows: WorkspaceSiteFact[] = [];
  for (const fact of list) {
    if (!fact || typeof fact.label !== 'string' || typeof fact.value !== 'string') continue;
    const label = fact.label.trim();
    const value = fact.value.trim();
    if (!label || !value) continue;
    const source = typeof fact.source === 'string' ? fact.source.trim() : '';
    rows.push({ id: fact.id, label, value, ...(source ? { source } : {}) });
  }
  return rows;
}

function FactList({ facts, title }: { facts: readonly WorkspaceSiteFact[]; title: string }) {
  return <ul className="asr-list" aria-label={title}>
    {facts.map(fact => <li key={fact.id} className="asr-fact">
      <span className="asr-fact-label">{fact.label}</span>
      <span className="asr-fact-value">{fact.value}</span>
      {fact.source ? <span className="asr-source">{fact.source}</span> : null}
    </li>)}
  </ul>;
}

export function AgentSiteReadCard({ site }: Props): JSX.Element | null {
  const groups = GROUPS.map(group => ({ ...group, facts: visibleFacts(site?.[group.key]) }));
  const total = groups.reduce((sum, group) => sum + group.facts.length, 0);
  // 一条事实都没有就不占版面，也不摆一张空卡。
  if (!total) return null;
  return <section className="ap-card asr-card" aria-label="场地判读">
    <div className="ap-card-head">
      <strong>场地判读</strong>
      <span>共 {total} 条</span>
    </div>
    {groups.map(group => {
      if (!group.facts.length) return null;
      if (group.facts.length > COMPACT_LIMIT) {
        return <details key={group.key} className="asr-fold">
          <summary>{group.title} · {group.facts.length} 条</summary>
          <FactList facts={group.facts} title={group.title}/>
        </details>;
      }
      return <section key={group.key} className="asr-group">
        <p className="asr-group-title">{group.title}</p>
        <FactList facts={group.facts} title={group.title}/>
      </section>;
    })}
  </section>;
}
