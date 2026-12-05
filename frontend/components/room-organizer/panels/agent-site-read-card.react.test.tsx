// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { AgentWorkspaceView, WorkspaceSiteFact } from '../lib/agent-workspace-view';
import { AgentSiteReadCard } from './agent-site-read-card';

afterEach(cleanup);

function fact(seq: number, over: Partial<WorkspaceSiteFact> = {}): WorkspaceSiteFact {
  return { id: `f${seq}`, label: `字段${seq}`, value: `值${seq}`, ...over };
}

function site(over: Partial<AgentWorkspaceView['site']> = {}): AgentWorkspaceView['site'] {
  return { confirmed: [], inferred: [], unknown: [], ...over };
}

describe('场地判读卡', () => {
  it('三段齐全时按「已核对 / 我推断 / 还不知道」的次序各成一段', () => {
    const { container } = render(<AgentSiteReadCard site={site({
      confirmed: [fact(1, { label: '场地宽度', value: '24 米', source: '场地图纸' })],
      inferred: [fact(2, { label: '净高', value: '6 米' })],
      unknown: [fact(3, { label: '承重', value: '需现场确认' })],
    })}/>);
    const titles = Array.from(container.querySelectorAll('.asr-group-title')).map(node => node.textContent);
    expect(titles).toEqual(['已核对', '我推断', '还不知道']);
    expect(screen.getByText('场地宽度')).toBeTruthy();
    expect(screen.getByText('24 米')).toBeTruthy();
    expect(screen.getByText('净高')).toBeTruthy();
    expect(screen.getByText('承重')).toBeTruthy();
    // 头部只给总数，不复述三段。
    expect(screen.getByText('共 3 条')).toBeTruthy();
  });

  it('空段整段不渲染，也不写「暂无」占位', () => {
    const { container } = render(<AgentSiteReadCard site={site({
      confirmed: [fact(1, { label: '场地宽度', value: '24 米' })],
    })}/>);
    expect(screen.getByText('已核对')).toBeTruthy();
    expect(screen.queryByText('我推断')).toBeNull();
    expect(screen.queryByText('还不知道')).toBeNull();
    expect(container.textContent).not.toContain('暂无');
    expect(container.querySelectorAll('.asr-group')).toHaveLength(1);
  });

  it('只有推断段时不靠空段撑版面', () => {
    const { container } = render(<AgentSiteReadCard site={site({
      inferred: [fact(1, { label: '净高', value: '6 米' })],
    })}/>);
    expect(Array.from(container.querySelectorAll('.asr-group-title')).map(node => node.textContent))
      .toEqual(['我推断']);
    expect(screen.getByText('共 1 条')).toBeTruthy();
  });

  it('有 source 才挂来源 chip，chip 里就是来源原文', () => {
    const { container } = render(<AgentSiteReadCard site={site({
      confirmed: [fact(1, { label: '场地宽度', value: '24 米', source: '场地图纸' })],
      inferred: [fact(2, { label: '净高', value: '6 米', source: '按层高推算' })],
    })}/>);
    const chips = Array.from(container.querySelectorAll('.asr-source'));
    expect(chips.map(node => node.textContent)).toEqual(['场地图纸', '按层高推算']);
    expect(chips[0]!.closest('.asr-fact')?.textContent).toContain('场地宽度');
  });

  it('没有 source（含只有空白）不显示空 chip', () => {
    const { container } = render(<AgentSiteReadCard site={site({
      confirmed: [
        fact(1, { label: '场地宽度', value: '24 米' }),
        fact(2, { label: '进深', value: '18 米', source: '   ' }),
      ],
    })}/>);
    const rows = Array.from(container.querySelectorAll('.asr-fact'));
    expect(rows).toHaveLength(2);
    expect(rows[0]!.querySelector('.asr-source')).toBeNull();
    expect(rows[1]!.querySelector('.asr-source')).toBeNull();
    expect(container.querySelectorAll('.asr-source')).toHaveLength(0);
  });

  it('超过 5 条的那一段收成一行摘要，标题带总数，展开才铺开逐条', () => {
    const six = [1, 2, 3, 4, 5, 6].map(seq => fact(seq));
    const { container } = render(<AgentSiteReadCard site={site({ confirmed: six, inferred: [fact(9)] })}/>);
    const summary = screen.getByText('已核对 · 6 条');
    const fold = summary.closest('details')!;
    expect(fold).toBeTruthy();
    expect(fold.open).toBe(false);
    // 6 条都在这一段里，不丢条目。
    expect(within(fold).getAllByRole('listitem')).toHaveLength(6);
    // 5 条以内的段直接平铺，不套折叠。
    expect(container.querySelectorAll('details')).toHaveLength(1);
    expect(screen.getByText('我推断')).toBeTruthy();
    fireEvent.click(summary);
    expect(fold.open).toBe(true);
  });

  it('恰好 5 条不折叠', () => {
    const five = [1, 2, 3, 4, 5].map(seq => fact(seq));
    const { container } = render(<AgentSiteReadCard site={site({ confirmed: five })}/>);
    expect(container.querySelectorAll('details')).toHaveLength(0);
    expect(container.querySelectorAll('.asr-fact')).toHaveLength(5);
    expect(screen.getByText('已核对')).toBeTruthy();
  });

  it('一条事实都没有时不占版面，也不摆空卡', () => {
    const { container } = render(<AgentSiteReadCard site={site()}/>);
    expect(container.innerHTML).toBe('');
  });

  it('label / value 缺文本的行直接不出现，不予补值', () => {
    const { container } = render(<AgentSiteReadCard site={site({
      confirmed: [
        fact(1, { label: '  ', value: '24 米' }),
        fact(2, { label: '进深', value: '   ' }),
        fact(3, { label: '场地宽度', value: '24 米' }),
      ],
    })}/>);
    expect(container.querySelectorAll('.asr-fact')).toHaveLength(1);
    expect(screen.getByText('共 1 条')).toBeTruthy();
  });

  it('不印置信度百分比这类没有真值的数字', () => {
    const { container } = render(<AgentSiteReadCard site={site({
      confirmed: [fact(1, { label: '场地宽度', value: '24 米', source: '场地图纸' })],
      inferred: [fact(2, { label: '净高', value: '6 米' })],
      unknown: [fact(3, { label: '承重', value: '需现场确认' })],
    })}/>);
    expect(container.textContent).not.toMatch(/%/);
    expect(container.textContent).not.toMatch(/置信度|把握/);
  });
});
