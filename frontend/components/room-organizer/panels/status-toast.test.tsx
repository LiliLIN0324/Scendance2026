// @vitest-environment jsdom
/**
 * 状态提示宿主护栏（2026-12-05 第十七批）。
 *
 * 为什么补：导出/分享结果、上传与导入失败全走这里（#374 用它替掉 window.alert）。
 * 坏了的表现是「失败没人看见」「分享链接要手抄却自己消失」「提示堆满挡住画布」。
 * 零测试。钉住：没通知不渲染；最多留 3 条且新的在前；error 用 alert 角色、
 * 其余用 status；info/success 4 s、error 7 s 自动消失、带待复制链接的不自动消失；
 * 关闭按钮只摘自己那条；卸载后不再接通知。
 */
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { notify } from '../lib/editor-notices';
import { StatusToastHost } from './status-toast';

function texts(container: HTMLElement): string[] {
  return [...container.querySelectorAll('.pc-glass')].map(node => node.textContent ?? '');
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('StatusToastHost 渲染', () => {
  it('没有通知时什么都不渲染', () => {
    const { container } = render(<StatusToastHost />);
    expect(container.querySelector('.pc-status-toasts')).toBeNull();
  });

  it('通知按角色分：出错用 alert，其余用 status', () => {
    const { container } = render(<StatusToastHost />);
    act(() => { notify('导出失败', 'error'); });
    expect(container.querySelector('.pc-glass')?.getAttribute('role')).toBe('alert');
    act(() => { notify('已复制分享链接', 'success'); });
    expect([...container.querySelectorAll('.pc-glass')].map(node => node.getAttribute('role')))
      .toEqual(['status', 'alert']);
  });

  it('最多留 3 条，新的排最前', () => {
    const { container } = render(<StatusToastHost />);
    act(() => {
      notify('第一条', 'info');
      notify('第二条', 'info');
      notify('第三条', 'info');
      notify('第四条', 'info');
    });
    expect(texts(container)).toEqual(['第四条', '第三条', '第二条']);
  });

  it('带待复制链接时给出只读输入框，聚焦即全选', () => {
    const select = vi.spyOn(HTMLInputElement.prototype, 'select');
    const { container } = render(<StatusToastHost />);
    act(() => { notify('剪贴板被拒绝，请手动复制', 'error', { copyText: 'https://scendance.example/s/abc' }); });
    const input = container.querySelector('input') as HTMLInputElement;
    expect(input.readOnly).toBe(true);
    expect(input.value).toBe('https://scendance.example/s/abc');
    fireEvent.focus(input);
    expect(select).toHaveBeenCalled();
    select.mockRestore();
  });
});

describe('StatusToastHost 自动消失', () => {
  it('info / success 4 秒后消失', () => {
    const { container } = render(<StatusToastHost />);
    act(() => { notify('已保存', 'success'); });
    act(() => { vi.advanceTimersByTime(3999); });
    expect(texts(container)).toHaveLength(1);
    act(() => { vi.advanceTimersByTime(1); });
    expect(texts(container)).toHaveLength(0);
  });

  it('error 多留一会儿：7 秒', () => {
    const { container } = render(<StatusToastHost />);
    act(() => { notify('上传失败', 'error'); });
    act(() => { vi.advanceTimersByTime(6999); });
    expect(texts(container)).toHaveLength(1);
    act(() => { vi.advanceTimersByTime(1); });
    expect(texts(container)).toHaveLength(0);
  });

  it('带待复制链接的提示不自动消失', () => {
    const { container } = render(<StatusToastHost />);
    act(() => { notify('请手动复制', 'error', { copyText: 'https://scendance.example/s/abc' }); });
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(texts(container)).toEqual(['请手动复制']);
  });
});

describe('StatusToastHost 关闭与卸载', () => {
  it('关闭按钮只摘自己那条', () => {
    const { container } = render(<StatusToastHost />);
    act(() => {
      notify('甲', 'info');
      notify('乙', 'info');
    });
    const closeButtons = [...container.querySelectorAll('button[aria-label="关闭提示"]')];
    fireEvent.click(closeButtons[0]);
    expect(texts(container)).toEqual(['甲']);
  });

  it('卸载后不再接通知', () => {
    const { container, unmount } = render(<StatusToastHost />);
    unmount();
    expect(() => { notify('卸载后的通知', 'info'); }).not.toThrow();
    expect(container.querySelector('.pc-status-toasts')).toBeNull();
  });
});
