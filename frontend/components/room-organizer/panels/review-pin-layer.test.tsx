// @vitest-environment jsdom
/**
 * 评审钉图层护栏（2026-12-05 第十七批）。
 *
 * 为什么补：这是评审页上「意见落在画布哪一点」的唯一入口——钉的编号、状态、位置
 * 和那句短输入都在这里。坏了的表现是「钉看不见 / 点不中 / 写了一半换位置文字还在 /
 * 提交把空串送出去」。零测试。
 */
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReviewPinLayer, type ReviewPinMark } from './review-pin-layer';

type Listener = () => void;

function makeControls() {
  const listeners = new Set<Listener>();
  return {
    addEventListener: (_type: 'change', listener: Listener) => { listeners.add(listener); },
    removeEventListener: (_type: 'change', listener: Listener) => { listeners.delete(listener); },
    emit: () => { for (const listener of [...listeners]) listener(); },
    size: () => listeners.size,
  };
}

class StubResizeObserver {
  static instances: StubResizeObserver[] = [];
  disconnected = false;
  constructor(readonly callback: () => void) { StubResizeObserver.instances.push(this); }
  observe() {}
  disconnect() { this.disconnected = true; }
}

const pins: ReviewPinMark[] = [
  { id: 'p1', n: 1, status: 'open', x: 1, y: 0, z: 2 },
  { id: 'p2', n: 2, status: 'resolved', x: 3, y: 0, z: 4 },
];
const draft = { x: 5, y: 0, z: 6 };

let screen: Record<string, { x: number; y: number } | null> = {};
const toScreen = (point: { x: number; y: number; z: number }) => screen[`${point.x},${point.z}`] ?? null;

function makeHost(width = 800, height = 600) {
  const host = document.createElement('div');
  Object.defineProperty(host, 'clientWidth', { value: width, configurable: true });
  Object.defineProperty(host, 'clientHeight', { value: height, configurable: true });
  document.body.appendChild(host);
  return host;
}

function setup(over: Partial<Parameters<typeof ReviewPinLayer>[0]> = {}) {
  const controls = makeControls();
  const onFocus = vi.fn();
  const onCommit = vi.fn();
  const onCancel = vi.fn();
  const props = {
    pins,
    activeId: null,
    draft: null,
    draftLabel: '钉在讲桌旁',
    toScreen,
    controlsRef: { current: controls },
    cameraReady: true,
    onFocus,
    onCommit,
    onCancel,
    ...over,
  } as Parameters<typeof ReviewPinLayer>[0];
  const host = makeHost();
  const view = render(<ReviewPinLayer {...props} />, { container: host });
  return { ...view, controls, props, onFocus, onCommit, onCancel };
}

beforeEach(() => {
  StubResizeObserver.instances = [];
  vi.stubGlobal('ResizeObserver', StubResizeObserver);
  screen = {
    '1,2': { x: 40, y: 60 },
    '3,4': { x: 140, y: 160 },
    '5,6': { x: 100, y: 50 },
  };
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('评审钉渲染', () => {
  it('没有钉也没有草稿时整层不渲染', () => {
    const { container } = setup({ pins: [] });
    expect(container.querySelector('.sc-review-pins')).toBeNull();
  });

  it('钉按投影落位，带编号、状态与无障碍标签', () => {
    const { container } = setup();
    const marks = [...container.querySelectorAll('.sc-review-pins button')];
    expect(marks).toHaveLength(2);
    expect(marks[0].textContent).toBe('1');
    expect(marks[0].getAttribute('aria-label')).toBe('议题 1');
    expect(marks[0].getAttribute('data-status')).toBe('open');
    expect((marks[0] as HTMLElement).style.left).toBe('40px');
    expect((marks[0] as HTMLElement).style.top).toBe('60px');
    expect(marks[1].getAttribute('data-status')).toBe('resolved');
  });

  it('点中某颗钉时高亮，点击把 id 交给上层', () => {
    const { container, onFocus } = setup({ activeId: 'p2' });
    const marks = [...container.querySelectorAll('.sc-review-pins button')];
    expect(marks[0].className).toBe('');
    expect(marks[1].className).toBe('is-on');
    fireEvent.click(marks[1]);
    expect(onFocus).toHaveBeenCalledWith('p2');
  });

  it('投影落在屏幕外的钉不画出来，其余照常', () => {
    screen['3,4'] = null;
    const { container } = setup();
    const marks = [...container.querySelectorAll('.sc-review-pins button')];
    expect(marks).toHaveLength(1);
    expect(marks[0].getAttribute('aria-label')).toBe('议题 1');
  });

  it('相机 change 后重算位置', () => {
    const { container, controls } = setup();
    screen['1,2'] = { x: 400, y: 300 };
    act(() => { controls.emit(); });
    const first = container.querySelector('.sc-review-pins button') as HTMLElement;
    expect(first.style.left).toBe('400px');
    expect(first.style.top).toBe('300px');
  });

  it('卸载时摘掉相机监听并断开尺寸观察', () => {
    const { unmount, controls } = setup();
    expect(controls.size()).toBe(1);
    unmount();
    expect(controls.size()).toBe(0);
    expect(StubResizeObserver.instances.every(observer => observer.disconnected)).toBe(true);
  });
});

describe('评审钉输入', () => {
  it('草稿处出输入框，位置夹在容器内', () => {
    const { container } = setup({ draft });
    const form = container.querySelector('.sc-review-composer') as HTMLElement;
    expect(form).not.toBeNull();
    expect(form.style.left).toBe('116px');
    expect(form.style.top).toBe('66px');
    expect(form.querySelector('p')?.textContent).toBe('钉在讲桌旁');
    const input = form.querySelector('input') as HTMLInputElement;
    expect(input.getAttribute('maxlength')).toBe('80');
    expect(input.getAttribute('placeholder')).toBe('写一句意见');
  });

  it('靠近右边缘时输入框不溢出容器', () => {
    screen['5,6'] = { x: 780, y: 590 };
    const { container } = setup({ draft });
    const form = container.querySelector('.sc-review-composer') as HTMLElement;
    expect(form.style.left).toBe('572px');
    expect(form.style.top).toBe('474px');
  });

  it('没写字时不能钉上，写了才提交原文', () => {
    const { container, onCommit } = setup({ draft });
    const form = container.querySelector('.sc-review-composer') as HTMLElement;
    const submit = form.querySelector('button[type="submit"]') as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    fireEvent.change(form.querySelector('input') as HTMLInputElement, { target: { value: '讲桌挡视线' } });
    expect(submit.disabled).toBe(false);
    fireEvent.submit(form);
    expect(onCommit).toHaveBeenCalledWith('讲桌挡视线');
  });

  it('只打空格仍然不能钉上', () => {
    const { container } = setup({ draft });
    const form = container.querySelector('.sc-review-composer') as HTMLElement;
    fireEvent.change(form.querySelector('input') as HTMLInputElement, { target: { value: '   ' } });
    expect((form.querySelector('button[type="submit"]') as HTMLButtonElement).disabled).toBe(true);
  });

  it('Esc 与「取消」都放弃草稿', () => {
    const { container, onCancel } = setup({ draft });
    const form = container.querySelector('.sc-review-composer') as HTMLElement;
    const input = form.querySelector('input') as HTMLInputElement;
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(onCancel).toHaveBeenCalledTimes(1);
    fireEvent.click(form.querySelector('button[type="button"]') as HTMLButtonElement);
    expect(onCancel).toHaveBeenCalledTimes(2);
  });

  it('换草稿位置后清掉写了一半的文字', () => {
    const { container, rerender, props } = setup({ draft });
    const input = container.querySelector('.sc-review-composer input') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '写了一半' } });
    expect(input.value).toBe('写了一半');
    screen['7,8'] = { x: 200, y: 200 };
    rerender(<ReviewPinLayer {...props} draft={{ x: 7, y: 0, z: 8 }} />);
    expect((container.querySelector('.sc-review-composer input') as HTMLInputElement).value).toBe('');
  });

  it('草稿投影落在屏幕外时不出输入框，钉照常在', () => {
    screen['5,6'] = null;
    const { container } = setup({ draft });
    expect(container.querySelector('.sc-review-composer')).toBeNull();
    expect(container.querySelectorAll('.sc-review-pins button')).toHaveLength(2);
  });
});
