// @vitest-environment jsdom
/**
 * 户外阶段建议条护栏（2026-12-05 第二十五批）。
 *
 * 为什么补：这条建议条是户外对话的「下一句」入口，三条不变量坏了都不报错：
 * ① 点它交出去的必须是完整 prompt（不是给人看的 hint），否则对话收到的句子是半截；
 * ② 轮播必须在「减少动态效果 / 暂停 / 悬停 / 聚焦」四种情况下停住——不然用户想点的那条
 *    自己滚走了，或者视障用户被自动滚动刷屏；
 * ③ 单条建议的阶段（people）不该出控制钮。
 */
import { act, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OutdoorStageSuggestion } from './outdoor-stage-suggestion';
import type { OutdoorStage } from '../lib/outdoor-agent-contract';

type Preference = { matches: boolean; listeners: Array<() => void>; removed: number };

function installMatchMedia(matches: boolean): Preference {
  const preference: Preference = { matches, listeners: [], removed: 0 };
  (window as unknown as { matchMedia: unknown }).matchMedia = vi.fn((query: string) => ({
    media: query,
    get matches() { return preference.matches; },
    addEventListener(_type: string, listener: () => void) { preference.listeners.push(listener); },
    removeEventListener(_type: string, listener: () => void) {
      preference.removed += 1;
      preference.listeners = preference.listeners.filter(item => item !== listener);
    },
  }));
  return preference;
}

function clearMatchMedia(): void {
  delete (window as unknown as { matchMedia?: unknown }).matchMedia;
}

const STAGES: OutdoorStage[] = ['place', 'scope', 'zones', 'main-routes', 'objects', 'sub-routes', 'people', 'refine-3d'];

function view(stage: OutdoorStage = 'place', onPick = vi.fn()) {
  const rendered = render(<OutdoorStageSuggestion stage={stage} onPick={onPick} />);
  const group = rendered.container.querySelector('.ap-stage-suggestion') as HTMLElement;
  const pick = rendered.container.querySelector('.ap-stage-suggestion-pick') as HTMLButtonElement;
  const control = rendered.container.querySelector('.ap-stage-suggestion-control') as HTMLButtonElement | null;
  const hint = () => rendered.container.querySelector('.ap-stage-suggestion-window span:not([aria-hidden])')?.textContent ?? '';
  return { ...rendered, group, pick, control, hint, onPick };
}

const tick = (ms = 4200) => act(() => { vi.advanceTimersByTime(ms); });

beforeEach(() => {
  vi.useFakeTimers();
  clearMatchMedia();
});

afterEach(() => {
  vi.useRealTimers();
  clearMatchMedia();
});

describe('OutdoorStageSuggestion 骨架', () => {
  it('是一组「下一句建议」，且不作为实时区播报（轮播不该刷屏读屏）', () => {
    const { group } = view();
    expect(group.getAttribute('role')).toBe('group');
    expect(group.getAttribute('aria-label')).toBe('下一句建议');
    expect(group.getAttribute('aria-live')).toBe('off');
  });

  it('八个阶段各有一条起手建议，没有一个是空串', () => {
    for (const stage of STAGES) {
      const { hint, unmount } = view(stage);
      expect(hint().trim()).not.toBe('');
      unmount();
    }
  });

  it('点建议交出去的是完整 prompt，不是给人看的 hint', () => {
    const { pick, onPick } = view('place');
    expect(pick.getAttribute('title')).toBe('先找杭州 IN77，核对可用范围');
    fireEvent.click(pick);
    expect(onPick).toHaveBeenCalledTimes(1);
    expect(onPick).toHaveBeenCalledWith('先找杭州 IN77，核对可用范围');
  });

  it('只有一条建议的阶段（people）不出控制钮', () => {
    const { control, hint } = view('people');
    expect(control).toBeNull();
    expect(hint()).toBe('按分区安排岗位和人数。');
  });

  it('多条建议的阶段都出控制钮', () => {
    for (const stage of STAGES.filter(item => item !== 'people')) {
      const { control, unmount } = view(stage);
      expect(control).not.toBeNull();
      expect(control?.getAttribute('type')).toBe('button');
      unmount();
    }
  });

  it('没有 matchMedia（老环境）时按「减少动态效果」处理：不自动轮播', () => {
    const { control, hint } = view('place');
    expect(control?.getAttribute('aria-label')).toBe('下一条建议');
    expect(hint()).toBe('先找场地，再核对可用范围。');
    tick(20_000);
    expect(hint()).toBe('先找场地，再核对可用范围。');
  });
});

describe('OutdoorStageSuggestion 减少动态效果', () => {
  it('系统开启减少动态效果：不轮播，按钮是「下一条建议」', () => {
    installMatchMedia(true);
    const { control, hint } = view('scope');
    expect(control?.getAttribute('aria-label')).toBe('下一条建议');
    tick(20_000);
    expect(hint()).toBe('确认哪一片场地真的能用。');
  });

  it('点「下一条建议」是手动前进，且不进暂停态', () => {
    installMatchMedia(true);
    const { control, hint } = view('scope');
    fireEvent.click(control as HTMLButtonElement);
    expect(hint()).toBe('只用一部分场地？可以重新圈。');
    expect(control?.getAttribute('aria-label')).toBe('下一条建议');
    tick(20_000);
    expect(hint()).toBe('只用一部分场地？可以重新圈。');
  });

  it('系统偏好中途变化会跟着改（订阅 change，卸载时退订）', () => {
    const preference = installMatchMedia(true);
    const { control, hint, unmount } = view('place');
    expect(control?.getAttribute('aria-label')).toBe('下一条建议');
    preference.matches = false;
    act(() => { preference.listeners.forEach(listener => listener()); });
    expect(control?.getAttribute('aria-label')).toBe('暂停建议轮播');
    tick();
    expect(hint()).toBe('带上城市和场馆名，我才能核。');
    unmount();
    expect(preference.removed).toBe(1);
  });
});

describe('OutdoorStageSuggestion 轮播', () => {
  it('默认每 4.2 秒换一条，滚到末尾回到第一条', () => {
    installMatchMedia(false);
    const { hint } = view('place');
    expect(hint()).toBe('先找场地，再核对可用范围。');
    tick();
    expect(hint()).toBe('带上城市和场馆名，我才能核。');
    tick();
    expect(hint()).toBe('地址、场馆、路口都行。');
    tick();
    expect(hint()).toBe('先找场地，再核对可用范围。');
  });

  it('换条时上一条作为「退场」留在窗口里但对读屏隐藏，新条是「入场」', () => {
    installMatchMedia(false);
    const { container, hint } = view('place');
    tick();
    const outgoing = container.querySelector('.ap-stage-suggestion-outgoing') as HTMLElement;
    expect(outgoing.textContent).toBe('先找场地，再核对可用范围。');
    expect(outgoing.getAttribute('aria-hidden')).toBe('true');
    const incoming = container.querySelector('.ap-stage-suggestion-incoming') as HTMLElement;
    expect(incoming.textContent).toBe(hint());
  });

  it('第一条没有「退场」条（没有上一条可退）', () => {
    installMatchMedia(false);
    const { container } = view('place');
    expect(container.querySelector('.ap-stage-suggestion-outgoing')).toBeNull();
    expect(container.querySelector('.ap-stage-suggestion-incoming')).toBeNull();
  });

  it('减少动态效果下即使手动前进也不留退场条（不做多余动效）', () => {
    installMatchMedia(true);
    const { container, control } = view('place');
    fireEvent.click(control as HTMLButtonElement);
    expect(container.querySelector('.ap-stage-suggestion-outgoing')).toBeNull();
    expect(container.querySelector('.ap-stage-suggestion-incoming')).toBeNull();
  });

  it('鼠标悬停时停住，移开继续', () => {
    installMatchMedia(false);
    const { group, hint } = view('place');
    fireEvent.pointerOver(group, { pointerType: 'mouse' });
    tick(20_000);
    expect(hint()).toBe('先找场地，再核对可用范围。');
    fireEvent.pointerOut(group, { pointerType: 'mouse' });
    tick();
    expect(hint()).toBe('带上城市和场馆名，我才能核。');
  });

  it('触摸 / 笔不算悬停（手指停在上面不该锁住轮播）', () => {
    installMatchMedia(false);
    const { group, hint } = view('place');
    fireEvent.pointerOver(group, { pointerType: 'touch' });
    tick();
    expect(hint()).toBe('带上城市和场馆名，我才能核。');
  });

  it('键盘聚焦在建议上时停住，失焦继续', () => {
    installMatchMedia(false);
    const { pick, hint } = view('place');
    fireEvent.focus(pick);
    tick(20_000);
    expect(hint()).toBe('先找场地，再核对可用范围。');
    fireEvent.blur(pick);
    tick();
    expect(hint()).toBe('带上城市和场馆名，我才能核。');
  });

  it('暂停钮：暂停后不滚，再点恢复；两态的读屏名与图标互换', () => {
    installMatchMedia(false);
    const { control, hint } = view('place');
    expect(control?.getAttribute('aria-label')).toBe('暂停建议轮播');
    expect(control?.querySelector('svg')).not.toBeNull();
    fireEvent.click(control as HTMLButtonElement);
    expect(control?.getAttribute('aria-label')).toBe('播放建议轮播');
    tick(20_000);
    expect(hint()).toBe('先找场地，再核对可用范围。');
    fireEvent.click(control as HTMLButtonElement);
    expect(control?.getAttribute('aria-label')).toBe('暂停建议轮播');
    tick();
    expect(hint()).toBe('带上城市和场馆名，我才能核。');
  });

  it('轮播着的建议条点出去的是当前那条的 prompt', () => {
    installMatchMedia(false);
    const { pick, onPick } = view('place');
    tick();
    fireEvent.click(pick);
    expect(onPick).toHaveBeenCalledWith('在杭州西湖文化广场找一块能办周末市集的场地');
  });

  it('每个阶段的条数对得上（place 3、people 1、其余 2）', () => {
    installMatchMedia(true);
    const expected: Record<OutdoorStage, number> = {
      place: 3,
      scope: 2,
      zones: 2,
      'main-routes': 2,
      objects: 2,
      'sub-routes': 2,
      people: 1,
      'refine-3d': 2,
    };
    for (const stage of STAGES) {
      const { control, hint, unmount } = view(stage);
      const seen = new Set([hint()]);
      if (expected[stage] === 1) {
        expect(control).toBeNull();
      } else {
        for (let i = 0; i < expected[stage] + 1; i += 1) {
          fireEvent.click(control as HTMLButtonElement);
          seen.add(hint());
        }
      }
      expect(seen.size).toBe(expected[stage]);
      unmount();
    }
  });

  it('单条阶段即使系统允许动效也不轮播', () => {
    installMatchMedia(false);
    const { hint } = view('people');
    tick(20_000);
    expect(hint()).toBe('按分区安排岗位和人数。');
  });
});
