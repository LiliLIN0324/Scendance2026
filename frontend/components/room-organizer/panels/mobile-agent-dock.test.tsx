// @vitest-environment jsdom
/**
 * 手机端对话收起条护栏（2026-12-05 第二十四批）。
 *
 * 为什么补：这条把「最后一句人话」压成一行，坏掉的表现是显示空白行、显示一条只有空白的
 * 气泡、或者把换行原样塞进一行里。四个 Agent 各自的头像语义（门厅是唯一的实体脸，其余三枚
 * 用与左轨一致的线性图标）也是这里定的，2026-11-21 刚删过三张实体头像。
 *
 * `agent-panel`（AGENT_META / useAgent）与 `rail-avatar` 换成桩：本文件只护这条收起条自己的
 * 行为；AGENT_META 的四个 id 与文案由它自己的模块负责。
 */
import { fireEvent, render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const bubbles = vi.fn<() => Array<{ text?: string }>>();
const run = vi.fn<() => { isRunning: boolean; eventLog: unknown[]; stepLog: unknown[]; plan: null }>();

vi.mock('./agent-run-panel', () => ({
  useAgentRun: () => run(),
}));

vi.mock('./agent-panel', () => ({
  AGENT_META: {
    door: { name: '活动', role: '活动需求、布置生成与方案确认' },
    bingo: { name: 'Bingo', role: '方案审校、问题钉与客户评审' },
    space: { name: '空间', role: '选址后的场地结构、图纸与环境' },
    material: { name: '物料', role: '物件规格、模型与生成' },
  },
  useAgent: () => ({ bubbles: bubbles() }),
}));
vi.mock('./rail-avatar', () => ({
  RailAvatar: ({ size }: { size: number }) => <span data-testid="door-face" data-size={size} />,
}));

const { MobileAgentDock } = await import('./mobile-agent-dock');

beforeEach(() => {
  bubbles.mockReset();
  bubbles.mockReturnValue([]);
  run.mockReset();
  run.mockReturnValue({ isRunning: false, eventLog: [], stepLog: [], plan: null });
});

function dock(agentId: 'door' | 'bingo' | 'space' | 'material' = 'door', onOpen = vi.fn()) {
  const view = render(<MobileAgentDock agentId={agentId} onOpen={onOpen} />);
  const button = view.container.querySelector('button.sc-mobile-dock') as HTMLButtonElement;
  return { ...view, button, onOpen };
}

describe('MobileAgentDock 手机端对话收起条', () => {
  it('整条是一个按钮，带 Agent 标识与读屏名', () => {
    const { button } = dock('space');
    expect(button.getAttribute('type')).toBe('button');
    expect(button.getAttribute('data-agent')).toBe('space');
    expect(button.getAttribute('aria-label')).toBe('展开 空间 对话');
  });

  it('点任意位置都是展开抽屉（真正的对话仍由 AgentPanel 承载）', () => {
    const { button, onOpen } = dock();
    fireEvent.click(button);
    fireEvent.click(button.querySelector('.sc-mobile-dock-field') as HTMLElement);
    expect(onOpen).toHaveBeenCalledTimes(2);
  });

  it('没有气泡时给一句起手式，而不是空行', () => {
    const { button } = dock('bingo');
    expect(button.querySelector('.sc-mobile-dock-msg span:nth-child(2)')?.textContent).toBe('Bingo · 说一句就能开始');
  });

  it('气泡全是空白也照样给起手式（不显示一条空白）', () => {
    bubbles.mockReturnValue([{ text: '' }, { text: '   ' }, { text: '\n\t' }]);
    const { button } = dock('material');
    expect(button.querySelector('.sc-mobile-dock-msg span:nth-child(2)')?.textContent).toBe('物料 · 说一句就能开始');
  });

  it('显示最后一条有字的气泡（更早的、更空白的都不算）', () => {
    bubbles.mockReturnValue([{ text: '最早的' }, { text: '最新的' }, { text: '   ' }]);
    const { button } = dock();
    expect(button.querySelector('.sc-mobile-dock-msg span:nth-child(2)')?.textContent).toBe('最新的');
  });

  it('气泡缺 text 字段不抛', () => {
    bubbles.mockReturnValue([{}, { text: '有字的' }]);
    expect(() => dock()).not.toThrow();
    expect(dock().button.querySelector('.sc-mobile-dock-msg span:nth-child(2)')?.textContent).toBe('有字的');
  });

  it('多行与连续空白压成一行', () => {
    bubbles.mockReturnValue([{ text: '第一行\n\n第二行   尾' }]);
    const { button } = dock();
    expect(button.querySelector('.sc-mobile-dock-msg span:nth-child(2)')?.textContent).toBe('第一行 第二行 尾');
  });

  it('运行中显示同一条工作台视图的当前步骤', () => {
    run.mockReturnValue({ isRunning: true, eventLog: [{ seq: 1, tool: 'get_scene', stage: 'started', outcome: null }], stepLog: [], plan: null });
    const { button } = dock();
    expect(button.querySelector('.sc-mobile-dock-status')?.textContent).toContain('进行中');
  });

  it('两侧首尾空格被去掉', () => {
    bubbles.mockReturnValue([{ text: '   包好的名字   ' }]);
    const { button } = dock();
    expect(button.querySelector('.sc-mobile-dock-msg span:nth-child(2)')?.textContent).toBe('包好的名字');
  });

  it('门厅用唯一的实体脸，其余三枚用线性图标（不再各带一张实体头像）', () => {
    expect(dock('door').container.querySelector('[data-testid="door-face"]')).not.toBeNull();
    for (const agentId of ['bingo', 'space', 'material'] as const) {
      const { container, unmount } = dock(agentId);
      expect(container.querySelector('[data-testid="door-face"]')).toBeNull();
      expect(container.querySelector('.sc-mobile-dock-glyph svg')).not.toBeNull();
      unmount();
    }
  });

  it('头像与展开图标都在消息行内，尺寸分别是 22 与 16', () => {
    const { container } = dock('door');
    expect(container.querySelector('[data-testid="door-face"]')?.getAttribute('data-size')).toBe('22');
    const msg = container.querySelector('.sc-mobile-dock-msg') as HTMLElement;
    const icons = msg.querySelectorAll('.sc-material-symbol');
    expect(icons).toHaveLength(1);
    expect((icons[0] as HTMLElement).style.width).toBe('16px');
    expect((icons[0] as HTMLElement).getAttribute('aria-hidden')).toBe('true');
    // 展开图标是实心 SVG 蒙版字形（fullscreen）：蒙版 URL 挂在内层 span 上，不是自绘 svg。
    const mask = icons[0].querySelector('span') as HTMLElement;
    expect(mask.getAttribute('aria-hidden')).toBe('true');
    expect(mask.getAttribute('style')).toContain('fullscreen-fill.svg');
  });

  it('输入位只是假输入框：占位文案与发送箭头都对读屏隐藏', () => {
    const { container } = dock();
    const field = container.querySelector('.sc-mobile-dock-field') as HTMLElement;
    expect(field.querySelector('span')?.textContent).toBe('说一句就好…');
    expect(container.querySelector('input, textarea')).toBeNull();
    const send = container.querySelector('.sc-mobile-dock-send') as HTMLElement;
    expect(send.getAttribute('aria-hidden')).toBe('true');
    const arrow = send.querySelector('.sc-material-symbol') as HTMLElement;
    expect(arrow).not.toBeNull();
    expect(arrow.style.width).toBe('16px');
    expect((arrow.querySelector('span') as HTMLElement).getAttribute('style')).toContain('arrow_upward-fill.svg');
  });

  it('四个 Agent 的图标名都已登记：渲染期间不报「未登记的图标名」（否则静默空白）', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      for (const agentId of ['door', 'bingo', 'space', 'material'] as const) {
        const { unmount } = dock(agentId);
        unmount();
      }
      expect(error.mock.calls.filter(call => String(call[0]).includes('未登记的图标名'))).toEqual([]);
    } finally {
      error.mockRestore();
    }
  });
});
