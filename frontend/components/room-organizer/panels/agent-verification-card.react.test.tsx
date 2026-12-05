// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { AgentWorkspaceView, WorkspaceCheckView } from '../lib/agent-workspace-view';
import { AgentVerificationCard } from './agent-verification-card';

afterEach(cleanup);

function check(seed: string, over: Partial<WorkspaceCheckView> = {}): WorkspaceCheckView {
  return { id: seed, code: null, label: `检查 ${seed}`, status: 'attention', detail: null, ...over };
}

function checks(over: Partial<AgentWorkspaceView['checks']> = {}): AgentWorkspaceView['checks'] {
  return { attention: [], unknown: [], passed: [], ...over };
}

describe('检查结果卡', () => {
  it('有 attention 时显示计数、条目与 detail', () => {
    render(<AgentVerificationCard checks={checks({
      attention: [check('a', { code: 'OVERLAP', detail: '涉及 2 个对象' })],
      unknown: [check('b', { label: '座位配套尚未核验' })],
    })}/>);
    expect(screen.getByText('检查结果')).toBeTruthy();
    expect(screen.getByText('需注意 1 · 未核验 1')).toBeTruthy();
    expect(screen.getByText('检查 a')).toBeTruthy();
    expect(screen.getByText('涉及 2 个对象')).toBeTruthy();
    expect(screen.getByText('OVERLAP')).toBeTruthy();
  });

  it('只有 unknown 时不显示“通过”，也不写“全部通过”', () => {
    const { container } = render(<AgentVerificationCard checks={checks({
      unknown: [check('u', { label: '安全条件未核验' })],
    })}/>);
    expect(screen.getByText('未核验')).toBeTruthy();
    expect(container.textContent).not.toContain('全部通过');
    expect(container.textContent).not.toContain('通过');
  });

  it('passed 有值才渲染折叠段', () => {
    const { container } = render(<AgentVerificationCard checks={checks({
      unknown: [check('u')],
      passed: [check('p', { status: 'passed', label: '边界已闭合' })],
    })}/>);
    expect(screen.getByText('通过 · 1')).toBeTruthy();
    expect(screen.getByText('边界已闭合')).toBeTruthy();
    expect(container.querySelector('details.avc-passed')).toBeTruthy();
  });

  it('attention 与 unknown 都为空时整卡不渲染', () => {
    const { container } = render(<AgentVerificationCard checks={checks({ passed: [check('p', { status: 'passed' })] })}/>);
    expect(container.innerHTML).toBe('');
  });

  it('完全没有 checks 时也不渲染空卡', () => {
    const { container } = render(<AgentVerificationCard checks={checks()}/>);
    expect(container.innerHTML).toBe('');
  });

  it('code 只作弱化标识，不当主标题', () => {
    const { container } = render(<AgentVerificationCard checks={checks({ attention: [check('a', { code: 'X9' })] })}/>);
    const code = container.querySelector('.avc-code');
    expect(code?.textContent).toBe('X9');
    const main = container.querySelector('.avc-item-main');
    expect(main?.textContent).toBe('检查 a');
  });
});
