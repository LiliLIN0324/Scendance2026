// @vitest-environment jsdom
/**
 * 键盘摆放提示条护栏（2026-12-05 第二十二批）。
 *
 * 为什么补：这块玻璃芯片只在「键盘摆放挂起」时出现，它同时承担两件事——
 * 告诉人此刻哪些键有效，以及不挡画布上的点击。零测试，而它已经因为定位改过一次：
 * `top: 72` 会落进头部统计框（窄桌面宽度下统计框折成两行，#299），现在钉在 104。
 * 另外钉住它用的是「解锁」图标：物件此刻还没落位，画成锁会让人以为已经锁住。
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { PlacementHint } from './placement-hint';

const LEGEND = '← ↑ → ↓ move · R rotate · Enter confirm · Esc cancel';

/** unlock 图标的锁梁：与 lock（闭合锁梁）区分开。 */
const UNLOCK_SHACKLE = 'M8 11V8a4 4 0 0 1 7 -2.6';
const LOCK_SHACKLE = 'M8 11V8a4 4 0 0 1 8 0v3';

afterEach(() => {
  cleanup();
});

describe('PlacementHint 键盘摆放提示', () => {
  it('没有挂起的摆放时不渲染任何节点', () => {
    const { container } = render(<PlacementHint active={false} />);
    expect(container.innerHTML).toBe('');
  });

  it('挂起时是一块 role=status 的提示条（读屏会播报）', () => {
    const { container } = render(<PlacementHint active />);
    const hint = container.querySelector('.pc-placement-hint');
    expect(hint).not.toBeNull();
    expect(hint?.getAttribute('role')).toBe('status');
  });

  it('定位口径：绝对定位、水平居中、top 104（#299：72 会落进头部统计框）', () => {
    const { container } = render(<PlacementHint active />);
    const hint = container.querySelector('.pc-placement-hint') as HTMLElement;
    expect(hint.style.position).toBe('absolute');
    expect(hint.style.top).toBe('104px');
    expect(hint.style.top).not.toBe('72px');
    expect(hint.style.left).toBe('50%');
    expect(hint.style.transform).toBe('translateX(-50%)');
    expect(hint.style.zIndex).toBe('30');
  });

  it('不拦画布点击：pointer-events 为 none', () => {
    const { container } = render(<PlacementHint active />);
    const hint = container.querySelector('.pc-placement-hint') as HTMLElement;
    expect(hint.style.pointerEvents).toBe('none');
  });

  it('图例逐字保留，五个键一个不缺', () => {
    const { container } = render(<PlacementHint active />);
    const chip = container.querySelector('.pc-glass') as HTMLElement;
    expect(chip.textContent).toBe(LEGEND);
    for (const key of ['←', '↑', '→', '↓', 'R', 'Enter', 'Esc']) {
      expect(LEGEND, key).toContain(key);
    }
  });

  it('芯片样式：深色玻璃、胶囊形、不换行', () => {
    const { container } = render(<PlacementHint active />);
    const chip = container.querySelector('.pc-glass') as HTMLElement;
    expect(chip.className).toContain('pc-glass--dark');
    expect(chip.style.display).toBe('inline-flex');
    expect(chip.style.alignItems).toBe('center');
    expect(chip.style.gap).toBe('8px');
    expect(chip.style.borderRadius).toBe('999px');
    expect(chip.style.whiteSpace).toBe('nowrap');
    expect(chip.style.fontSize).toBe('11px');
  });

  it('图标是 14px 的「解锁」而不是「锁」：此刻物件还没落位', () => {
    const { container } = render(<PlacementHint active />);
    const svg = container.querySelector('svg');
    expect(svg?.getAttribute('width')).toBe('14');
    expect(svg?.getAttribute('height')).toBe('14');
    expect(svg?.getAttribute('aria-hidden')).toBe('true');
    expect(svg?.innerHTML).toContain(UNLOCK_SHACKLE);
    expect(svg?.innerHTML).not.toContain(LOCK_SHACKLE);
  });
});
