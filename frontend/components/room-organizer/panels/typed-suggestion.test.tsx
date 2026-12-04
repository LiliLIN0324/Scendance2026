// @vitest-environment jsdom
/**
 * 输入框引导句护栏（2026-12-05 第二十二批）。
 *
 * 为什么补：三格输入框（活动 / 空间 / 物料）共用这一份引导句，零测试，而它坏掉的方式
 * 都很安静：Bingo 脸拿到空槽会渲染一个点不动的空按钮；轮换串到别的清单会把「先找杭州 IN77」
 * 塞进宴会续排；减少动效的系统上逐字打不出来；点半句只填半句。
 *
 * 钉住：取值（bingo 无引导句、三张脸各一份、宴会与地图优先两套清单的口径）、
 * 打字与轮换（72 ms 一字、打满后 1400 ms 换下一句、末尾回到第一句、清单换了就重置）、
 * 减少动效（一次显示整句且不排定时器、没有 matchMedia 时按减少动效处理）、
 * Ghost 本体（可点时是按钮且只填整句、不可点时不带 is-pickable）。
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AGENT_INPUT_SUGGESTIONS,
  BANQUET_INPUT_SUGGESTIONS,
  PLACE_INPUT_SUGGESTIONS,
  SuggestionGhost,
  agentInputSuggestions,
  useSuggestion,
} from './typed-suggestion';
import type { ChatAgent } from './agent-chat-store';

const LIST = ['第一句', '第二句'] as const;
const OTHER_LIST = ['新的一句', '新的二句'] as const;

const originalMatchMedia = Object.getOwnPropertyDescriptor(window, 'matchMedia');

function stubMotion(matches: boolean | undefined): void {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: vi.fn(() => ({ matches })),
  });
}

function Probe({ list }: { list: readonly string[] | undefined }): JSX.Element {
  const { full, shown } = useSuggestion(list);
  return (
    <span data-testid="probe" data-full={full}>
      {shown}
    </span>
  );
}

const probe = (): HTMLElement => screen.getByTestId('probe');

afterEach(() => {
  vi.useRealTimers();
  if (originalMatchMedia) Object.defineProperty(window, 'matchMedia', originalMatchMedia);
  else Reflect.deleteProperty(window, 'matchMedia');
  cleanup();
});

describe('引导句取值', () => {
  it('Bingo 脸没有引导句：返回 undefined，调用方据此不渲染空槽', () => {
    expect(agentInputSuggestions('bingo')).toBeUndefined();
  });

  it.each(['door', 'space', 'material'] as const)('%s 脸拿到自己的清单，每条都非空', (agent) => {
    const list = agentInputSuggestions(agent);
    expect(list).toBeDefined();
    expect(list?.length).toBeGreaterThan(0);
    for (const sentence of list ?? []) expect(sentence.trim().length).toBeGreaterThan(0);
  });

  it('清单只有三张脸，door 只留一句（门脸问需求，不给空间/物料例句）', () => {
    expect(Object.keys(AGENT_INPUT_SUGGESTIONS).sort()).toEqual(['door', 'material', 'space']);
    expect(AGENT_INPUT_SUGGESTIONS.door).toHaveLength(1);
    expect(AGENT_INPUT_SUGGESTIONS.space.length).toBeGreaterThan(1);
    expect(AGENT_INPUT_SUGGESTIONS.material.length).toBeGreaterThan(1);
  });

  it('宴会续排三句：都是宴会语境，不夹带地点', () => {
    expect(BANQUET_INPUT_SUGGESTIONS).toHaveLength(3);
    for (const sentence of BANQUET_INPUT_SUGGESTIONS) {
      expect(sentence).not.toContain('杭州');
      expect(sentence).not.toContain('核对可用范围');
    }
    expect(BANQUET_INPUT_SUGGESTIONS.join('|')).toContain('加座');
  });

  it('地图优先三句：每句点名杭州，且不出现无地点的设计句', () => {
    expect(PLACE_INPUT_SUGGESTIONS).toHaveLength(3);
    for (const sentence of PLACE_INPUT_SUGGESTIONS) {
      expect(sentence, sentence).toContain('杭州');
      for (const banned of ['室内', '发布会', '12×9']) expect(sentence, sentence).not.toContain(banned);
    }
    expect(PLACE_INPUT_SUGGESTIONS.some((sentence) => sentence.includes('核对可用范围'))).toBe(true);
  });

  it('每句一行放得下：不超过 30 个字', () => {
    const all: string[] = [
      ...BANQUET_INPUT_SUGGESTIONS,
      ...PLACE_INPUT_SUGGESTIONS,
      ...Object.values(AGENT_INPUT_SUGGESTIONS).flat(),
    ];
    for (const sentence of all) expect(sentence.length, sentence).toBeLessThanOrEqual(30);
  });
});

describe('useSuggestion 打字与轮换', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  /**
   * 每次定时器触发都要单独 act：一次 act 里只结算一拍（下一个字要等这次重渲染后的 effect 才排），
   * 所以不能一口气 advance 216 ms 指望打满整句。
   */
  function tick(times = 1, ms = 72): void {
    for (let i = 0; i < times; i += 1) {
      act(() => {
        vi.advanceTimersByTime(ms);
      });
    }
  }

  it('没有清单：full 与 shown 都是空串（调用方据此不渲染）', () => {
    stubMotion(false);
    render(<Probe list={undefined} />);
    expect(probe().dataset.full).toBe('');
    expect(probe().textContent).toBe('');
  });

  it('空数组：同样安静返回空串，不抛', () => {
    stubMotion(false);
    expect(() => render(<Probe list={[]} />)).not.toThrow();
    expect(probe().dataset.full).toBe('');
    expect(probe().textContent).toBe('');
  });

  it('系统减少动效：一次显示整句，且不排任何定时器', () => {
    stubMotion(true);
    render(<Probe list={LIST} />);
    expect(probe().dataset.full).toBe(LIST[0]);
    expect(probe().textContent).toBe(LIST[0]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('没有 matchMedia 的环境按减少动效处理，不抛也不逐字打', () => {
    Reflect.deleteProperty(window, 'matchMedia');
    render(<Probe list={LIST} />);
    expect(probe().textContent).toBe(LIST[0]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('动效模式：从空开始，72 ms 出一个字', () => {
    stubMotion(false);
    render(<Probe list={LIST} />);
    expect(probe().dataset.full).toBe(LIST[0]);
    expect(probe().textContent).toBe('');
    act(() => {
      vi.advanceTimersByTime(72);
    });
    expect(probe().textContent).toBe('第');
    act(() => {
      vi.advanceTimersByTime(72);
    });
    expect(probe().textContent).toBe('第一');
    act(() => {
      vi.advanceTimersByTime(72);
    });
    expect(probe().textContent).toBe(LIST[0]);
  });

  it('打满后停 1400 ms 换下一句，并从头再打', () => {
    stubMotion(false);
    render(<Probe list={LIST} />);
    tick(3);
    expect(probe().textContent).toBe(LIST[0]);
    tick(1, 1400);
    expect(probe().dataset.full).toBe(LIST[1]);
    expect(probe().textContent).toBe('');
    tick(1);
    expect(probe().textContent).toBe('第');
  });

  it('轮换到末尾回到第一句', () => {
    stubMotion(false);
    render(<Probe list={LIST} />);
    tick(3);
    tick(1, 1400);
    expect(probe().dataset.full).toBe(LIST[1]);
    tick(3);
    tick(1, 1400);
    expect(probe().dataset.full).toBe(LIST[0]);
    expect(probe().textContent).toBe('');
  });

  it('清单换了：回到第一句并重置进度，不串到旧清单的下一条', () => {
    stubMotion(false);
    const { rerender } = render(<Probe list={LIST} />);
    tick(3);
    tick(1, 1400);
    expect(probe().dataset.full).toBe(LIST[1]);
    tick(1);
    expect(probe().textContent).toBe('第');
    act(() => {
      rerender(<Probe list={OTHER_LIST} />);
    });
    expect(probe().dataset.full).toBe(OTHER_LIST[0]);
    expect(probe().textContent).toBe('');
  });
});

describe('SuggestionGhost 引导句本体', () => {
  it('不可点：span，对读屏隐藏，data-suggestion 是整句，文本是已打出的部分', () => {
    const { container } = render(<SuggestionGhost className="ap-ghost" full="第一句" shown="第一" />);
    const ghost = container.firstElementChild as HTMLElement;
    expect(ghost.tagName).toBe('SPAN');
    expect(ghost.className).toBe('ap-ghost');
    expect(ghost.getAttribute('aria-hidden')).toBe('true');
    expect(ghost.dataset.suggestion).toBe('第一句');
    expect(ghost.textContent).toBe('第一');
  });

  it('可点：按钮，不进 Tab 序列（tabIndex=-1），仍对读屏隐藏', () => {
    const { container } = render(
      <SuggestionGhost className="ap-ghost" full="第一句" shown="第一" onPick={() => {}} />,
    );
    const ghost = container.firstElementChild as HTMLElement;
    expect(ghost.tagName).toBe('BUTTON');
    expect(ghost.getAttribute('type')).toBe('button');
    expect(ghost.getAttribute('aria-hidden')).toBe('true');
    expect(ghost.getAttribute('tabindex')).toBe('-1');
    expect(ghost.className).toBe('ap-ghost is-pickable');
    expect(ghost.dataset.suggestion).toBe('第一句');
    expect(ghost.textContent).toBe('第一');
  });

  it('点一下只把整句填进输入框，不替人发送、也不填半句', () => {
    const onPick = vi.fn();
    const { container } = render(
      <SuggestionGhost className="ap-ghost" full="第一句" shown="第一" onPick={onPick} />,
    );
    fireEvent.click(container.firstElementChild as HTMLElement);
    expect(onPick).toHaveBeenCalledTimes(1);
    expect(onPick).toHaveBeenCalledWith('第一句');
  });

  it('不可点时点击不抛（span 没有动作）', () => {
    const { container } = render(<SuggestionGhost className="ap-ghost" full="第一句" shown="第一句" />);
    expect(() => fireEvent.click(container.firstElementChild as HTMLElement)).not.toThrow();
  });
});

describe('类型口径', () => {
  it('四张脸都在 ChatAgent 里，取值函数对每一张都不抛', () => {
    const agents: ChatAgent[] = ['door', 'bingo', 'space', 'material'];
    for (const agent of agents) expect(() => agentInputSuggestions(agent)).not.toThrow();
  });
});
