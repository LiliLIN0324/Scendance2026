// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('./agent-run-panel', () => ({
  useAgentRun: () => ({ isRunning: false, phase: null, plan: null, eventLog: [], stepLog: [] }),
  AgentRunPanel: () => <div data-testid="run-panel">运行过程</div>,
}));

import { AgentWorkspace } from './agent-workspace';

afterEach(cleanup);

describe('Agent 工作台外壳', () => {
  it('把场地判读、检查结果、运行过程、项目偏好按同一份视图摆出来', () => {
    const { container } = render(<AgentWorkspace
      proposal={{ warnings: [{ code: 'SAFETY_CHECKS_UNKNOWN', ids: [] }] }}
      site={{
        confirmed: [{ id: 'size', label: '场地', value: '12×9 米', source: '场地图纸' }],
        unknown: [{ id: 'exit', label: '出口', value: '未提供' }],
      }}
      memory={{ project: [{ id: 'm1', text: '通道至少 1.2 米', source: 'user' }], applied: true }}
    />);
    expect(screen.getByText('场地判读')).toBeTruthy();
    expect(screen.getByText('检查结果')).toBeTruthy();
    expect(screen.getByTestId('run-panel')).toBeTruthy();
    expect(screen.getByText('项目偏好 · 1 条')).toBeTruthy();
    expect(screen.getByText('本次沿用')).toBeTruthy();
    expect(container.textContent).not.toContain('SAFETY_CHECKS_UNKNOWN');
    expect(container.textContent).not.toContain('全部通过');
  });

  it('没有 proposal 时不摆检查卡，也不补默认值', () => {
    const { container } = render(<AgentWorkspace/>);
    expect(screen.queryByText('检查结果')).toBeNull();
    expect(screen.queryByText('场地判读')).toBeNull();
    expect(screen.queryByText(/项目偏好/)).toBeNull();
    expect(container.textContent).toContain('运行过程');
  });
});
