// @vitest-environment jsdom
import { render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { Bubbles, ToolCallTrace, type Bubble } from './agent-bubbles';

it('renders the current outdoor question once, after its thought record', () => {
  const bubbles: Bubble[] = [
    { id: 'previous', role: 'agent', text: '要办什么活动？', outdoorQuestion: true },
    { id: 'request', role: 'user', text: '帮我设计一下场地' },
    { id: 'question', role: 'agent', text: '请补充：①活动类型；②预计人数；③室内区域用途。', outdoorQuestion: true },
  ];
  render(<Bubbles bubbles={bubbles} sessionKey="fixture" beforeLatestQuestion={<details><summary>思考记录</summary></details>}
    onPickOption={vi.fn()} onOpenMaterials={vi.fn()} />);
  const thought = screen.getByText('思考记录');
  const question = screen.getByRole('region', { name: '待你回复' });
  expect(thought.compareDocumentPosition(question) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(screen.getAllByText('请补充：')).toHaveLength(1);
  expect(within(question).getAllByRole('listitem')).toHaveLength(3);
  expect(screen.getByRole('region', { name: '追问' })).toBeTruthy();
});

it('shows a stop control whenever the agent is still understanding, not only on one status line', () => {
  const onStop = vi.fn();
  const { rerender } = render(<ToolCallTrace line="正在查找场地…" rows={[]} understanding onStop={onStop} />);
  screen.getByRole('button', { name: '停止等待' }).click();
  expect(onStop).toHaveBeenCalledTimes(1);

  rerender(<ToolCallTrace line="正在查找场地…" rows={[]} understanding={false} onStop={onStop} />);
  expect(screen.queryByRole('button', { name: '停止等待' })).toBeNull();
});

it('renders a markdown link in an agent bubble as a real anchor', () => {
  const message: Bubble = {
    id: 'saved-plan', role: 'agent',
    text: '已保留优化前的完整本机方案：[打开原方案](?project=agent-before-1&mode=outdoor)。当前优化也可整批撤销。',
  };
  render(<Bubbles bubbles={[message]} sessionKey="fixture" onPickOption={vi.fn()} onOpenMaterials={vi.fn()} />);
  const link = screen.getByRole('link', { name: '打开原方案' });
  expect(link.getAttribute('href')).toBe('?project=agent-before-1&mode=outdoor');
  expect(screen.queryByText(/\[打开原方案\]/)).toBeNull();
});

it('keeps repeated text from distinct turns but renders each message id only once', () => {
  const message: Bubble = { id: 'request', role: 'user', text: '帮我设计一下场地' };
  const { container } = render(<Bubbles bubbles={[message, message, { ...message, id: 'second-request' }]} sessionKey="fixture"
    onPickOption={vi.fn()} onOpenMaterials={vi.fn()} />);
  expect(within(container).getAllByText(message.text)).toHaveLength(2);
});
