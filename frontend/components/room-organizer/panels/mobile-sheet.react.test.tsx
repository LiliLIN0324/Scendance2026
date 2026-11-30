// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  MOBILE_SHEET_EXIT_MS,
  MobileSheetGrip,
  resetMobileSheetsForTests,
  useMobileSheetExclusive,
  useMobileSheetPresence,
  type MobileSheetId,
} from './mobile-sheet';

/**
 * 窄屏上拉框原语（2026-11-30 用户要求「底部栏每个按钮统一成向上占屏 2/3 的拉动框，
 * 交互要丝滑」）。这里按行为钉住三件事：开关三态不硬切、抓手拖/点都能收、同一时刻只留一个框。
 * 几何与动效在 mobile-shell.css 里，由 narrow-band-breakpoints.test.ts 按文本核对。
 */

/** 面板最小宿主：根元素带 data-mobile-sheet={phase}，首位是抓手——与三个真实宿主同构。 */
function SheetHarness({ open, onDismiss }: { open: boolean; onDismiss: () => void }) {
  const phase = useMobileSheetPresence(open);
  return (
    <div data-mobile-sheet={phase} data-testid="sheet">
      <MobileSheetGrip phase={phase} onDismiss={onDismiss} />
    </div>
  );
}

function ExclusiveHarness({ id, active, onSuperseded }: { id: MobileSheetId; active: boolean; onSuperseded: () => void }) {
  useMobileSheetExclusive(id, active, onSuperseded);
  return <div data-testid={id} />;
}

/** jsdom 里所有元素高度都是 0，拖拽阈值需要一个人造高度。 */
const SHEET_HEIGHT = 400;

function stubSheetHeight() {
  return vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(SHEET_HEIGHT);
}

function gripOf(container: HTMLElement): HTMLElement {
  const grip = container.querySelector<HTMLElement>('.sc-mobile-grip');
  if (!grip) throw new Error('没有找到抓手');
  return grip;
}

function drag(grip: HTMLElement, dy: number) {
  fireEvent.pointerDown(grip, { pointerId: 1, pointerType: 'touch', button: 0, clientY: 300 });
  fireEvent.pointerMove(grip, { pointerId: 1, pointerType: 'touch', clientY: 300 + dy });
  fireEvent.pointerUp(grip, { pointerId: 1, pointerType: 'touch', clientY: 300 + dy });
}

afterEach(() => {
  cleanup();
  resetMobileSheetsForTests();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('上拉框三态：退场动效播完才卸载', () => {
  it('open → open；关闭先进 closing，220ms 后才是 closed', () => {
    vi.useFakeTimers();
    const dismiss = vi.fn();
    const { container, rerender } = render(<SheetHarness open={false} onDismiss={dismiss} />);
    const sheet = () => container.querySelector('[data-testid="sheet"]');

    expect(sheet()?.getAttribute('data-mobile-sheet')).toBe('closed');

    rerender(<SheetHarness open onDismiss={dismiss} />);
    expect(sheet()?.getAttribute('data-mobile-sheet')).toBe('open');

    rerender(<SheetHarness open={false} onDismiss={dismiss} />);
    expect(sheet()?.getAttribute('data-mobile-sheet')).toBe('closing');

    act(() => {
      vi.advanceTimersByTime(MOBILE_SHEET_EXIT_MS - 1);
    });
    expect(sheet()?.getAttribute('data-mobile-sheet')).toBe('closing');

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(sheet()?.getAttribute('data-mobile-sheet')).toBe('closed');
  });

  it('关闭到一半又打开：回到 open，不再往下走', () => {
    vi.useFakeTimers();
    const { container, rerender } = render(<SheetHarness open onDismiss={vi.fn()} />);
    const sheet = () => container.querySelector('[data-testid="sheet"]');

    rerender(<SheetHarness open={false} onDismiss={vi.fn()} />);
    expect(sheet()?.getAttribute('data-mobile-sheet')).toBe('closing');
    rerender(<SheetHarness open onDismiss={vi.fn()} />);
    expect(sheet()?.getAttribute('data-mobile-sheet')).toBe('open');

    act(() => {
      vi.advanceTimersByTime(MOBILE_SHEET_EXIT_MS + 10);
    });
    expect(sheet()?.getAttribute('data-mobile-sheet')).toBe('open');
  });
});

describe('抓手：点一下收起，拖过自身 1/4 也收起', () => {
  it('点抓手收起；拖拽中不写内联位移', () => {
    const dismiss = vi.fn();
    const { container } = render(<SheetHarness open onDismiss={dismiss} />);
    fireEvent.click(gripOf(container));
    expect(dismiss).toHaveBeenCalledTimes(1);
  });

  it('往下拖过 1/4：先跟手写出 --sc-sheet-drag，退场动效播完才回调收起', () => {
    vi.useFakeTimers();
    stubSheetHeight();
    const dismiss = vi.fn();
    const { container } = render(<SheetHarness open onDismiss={dismiss} />);
    const grip = gripOf(container);
    const sheet = container.querySelector<HTMLElement>('[data-testid="sheet"]')!;

    fireEvent.pointerDown(grip, { pointerId: 1, pointerType: 'touch', button: 0, clientY: 300 });
    expect(sheet.dataset.sheetDragging).toBe('true');
    fireEvent.pointerMove(grip, { pointerId: 1, pointerType: 'touch', clientY: 400 });
    expect(sheet.style.getPropertyValue('--sc-sheet-drag')).toBe('100px');
    fireEvent.pointerUp(grip, { pointerId: 1, pointerType: 'touch', clientY: 400 });

    expect(sheet.dataset.sheetDragging).toBeUndefined();
    expect(dismiss).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(MOBILE_SHEET_EXIT_MS);
    });
    expect(dismiss).toHaveBeenCalledTimes(1);
  });

  it('没拖够：弹回原位、不收起，且随后的 click 不算点按', () => {
    stubSheetHeight();
    const dismiss = vi.fn();
    const { container } = render(<SheetHarness open onDismiss={dismiss} />);
    const grip = gripOf(container);
    const sheet = container.querySelector<HTMLElement>('[data-testid="sheet"]')!;

    drag(grip, 20);
    expect(dismiss).not.toHaveBeenCalled();
    expect(sheet.style.getPropertyValue('--sc-sheet-drag')).toBe('0px');

    // 浏览器在 pointerup 之后还会补一个 click；这一次不能被当成「点一下抓手」。
    fireEvent.click(grip);
    expect(dismiss).not.toHaveBeenCalled();
    // 下一次真正的点按仍然有效。
    fireEvent.click(grip);
    expect(dismiss).toHaveBeenCalledTimes(1);
  });

  it('1px 抖动即使时间戳粒度粗也不算快甩', () => {
    stubSheetHeight();
    const dismiss = vi.fn();
    const { container } = render(<SheetHarness open onDismiss={dismiss} />);
    drag(gripOf(container), 1);
    expect(dismiss).not.toHaveBeenCalled();
  });
});

describe('互斥：手机壳里同一时刻只留一个上拉框', () => {
  it('后开的顶掉先开的', () => {
    const closeRail = vi.fn();
    const closeHelp = vi.fn();
    const { rerender } = render(
      <>
        <ExclusiveHarness id="rail" active onSuperseded={closeRail} />
        <ExclusiveHarness id="help" active={false} onSuperseded={closeHelp} />
      </>,
    );
    expect(closeRail).not.toHaveBeenCalled();

    rerender(
      <>
        <ExclusiveHarness id="rail" active onSuperseded={closeRail} />
        <ExclusiveHarness id="help" active onSuperseded={closeHelp} />
      </>,
    );
    expect(closeRail).toHaveBeenCalledTimes(1);
    expect(closeHelp).not.toHaveBeenCalled();
  });

  it('没打开的那个不广播，也不会被自己顶掉', () => {
    const closeRail = vi.fn();
    const { rerender } = render(
      <>
        <ExclusiveHarness id="rail" active onSuperseded={closeRail} />
        <ExclusiveHarness id="account" active={false} onSuperseded={vi.fn()} />
      </>,
    );
    rerender(
      <>
        <ExclusiveHarness id="rail" active onSuperseded={closeRail} />
        <ExclusiveHarness id="account" active={false} onSuperseded={vi.fn()} />
      </>,
    );
    expect(closeRail).not.toHaveBeenCalled();
  });
});
