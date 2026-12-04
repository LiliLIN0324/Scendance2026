// @vitest-environment jsdom
/**
 * 采集覆盖环护栏（2026-12-05 第十七批）。
 *
 * 为什么补：采集指引里它只回答一件事——「还有哪一格没拍到、往哪走」。算错段号
 * 或把空段画成已覆盖，用户会以为拍全了然后带着缺口的素材进重建。零测试。
 * 钉住：24 段与角度归一（含负角、超 360、非有限值）；空格可点可键盘选中并给方向；
 * 已覆盖段不可点；环向读数与缺口数如实。
 */
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { CoverageDial } from './coverage-dial';

const SEGMENTS = 24;

function segments(container: HTMLElement): SVGPathElement[] {
  return [...container.querySelectorAll<SVGPathElement>('path.cg-dial-seg')];
}

afterEach(() => {
  cleanup();
});

describe('CoverageDial 覆盖计算', () => {
  it('固定 24 段，无障碍标签带覆盖度与缺口数', () => {
    const { container, getByTestId } = render(<CoverageDial headings={[]} coverageDeg={0} />);
    expect(segments(container)).toHaveLength(SEGMENTS);
    expect(getByTestId('coverage-dial').getAttribute('aria-label')).toBeNull();
    expect(container.querySelector('svg')?.getAttribute('aria-label')).toBe('环向覆盖 0 度，缺失 24 格');
  });

  it('角度归一到 0–360 并落进对应段', () => {
    const { container } = render(<CoverageDial headings={[0, 15, 359, -10, 720]} coverageDeg={75} />);
    const covered = segments(container).filter(node => node.classList.contains('is-covered'));
    expect(covered.map(node => node.getAttribute('aria-label'))).toEqual([
      '0° 已覆盖', '15° 已覆盖', '345° 已覆盖',
    ]);
    expect(container.querySelector('svg')?.getAttribute('aria-label')).toBe('环向覆盖 75 度，缺失 21 格');
  });

  it('null 与非有限角度不算覆盖', () => {
    const { container } = render(<CoverageDial headings={[null, Number.NaN, Number.POSITIVE_INFINITY, 30]} coverageDeg={15} />);
    expect(segments(container).filter(node => node.classList.contains('is-covered'))).toHaveLength(1);
    expect(container.querySelector('svg')?.getAttribute('aria-label')).toBe('环向覆盖 15 度，缺失 23 格');
  });

  it('拍满 24 段时缺口为 0', () => {
    const headings = Array.from({ length: SEGMENTS }, (_, index) => index * 15);
    const { container } = render(<CoverageDial headings={headings} coverageDeg={360} />);
    expect(container.querySelector('svg')?.getAttribute('aria-label')).toBe('环向覆盖 360 度，缺失 0 格');
    expect(container.querySelector('.cg-dial-label')?.textContent).toBe('已覆盖 / 0 格空');
    expect(segments(container).some(node => node.classList.contains('is-gap'))).toBe(false);
  });

  it('读数取整，compact 走紧凑样式', () => {
    const { container, getByTestId } = render(<CoverageDial headings={[0]} coverageDeg={22.6} compact />);
    expect(container.querySelector('.cg-dial-value')?.textContent).toBe('23°');
    expect(getByTestId('coverage-dial').className).toContain('is-compact');
  });
});

describe('CoverageDial 空格交互', () => {
  it('空格可点并给方向提示，已覆盖段不可点', () => {
    const { container } = render(<CoverageDial headings={[0]} coverageDeg={15} />);
    const paths = segments(container);
    expect(paths[0].getAttribute('role')).toBeNull();
    expect(paths[0].getAttribute('tabindex')).toBeNull();
    expect(paths[1].getAttribute('role')).toBe('button');
    expect(paths[1].getAttribute('tabindex')).toBe('0');
    expect(paths[1].getAttribute('aria-label')).toBe('15° 还空着');

    fireEvent.click(paths[0]);
    expect(container.querySelector('.cg-dial-copy p')?.className).toBe('');

    fireEvent.click(paths[5]);
    const hint = container.querySelector('.cg-dial-copy p.is-warn');
    expect(hint?.textContent).toBe('75° 方向还空着：朝那边走两步，站定后向外拍一张。');
  });

  it('键盘 Enter 与空格都能选中，其它键不选', () => {
    const { container } = render(<CoverageDial headings={[]} coverageDeg={0} />);
    const paths = segments(container);
    fireEvent.keyDown(paths[2], { key: 'a' });
    expect(container.querySelector('.cg-dial-copy p')?.className).toBe('');
    fireEvent.keyDown(paths[2], { key: 'Enter' });
    expect(container.querySelector('.cg-dial-copy p.is-warn')?.textContent).toContain('30° 方向还空着');
    fireEvent.keyDown(paths[3], { key: ' ' });
    expect(container.querySelector('.cg-dial-copy p.is-warn')?.textContent).toContain('45° 方向还空着');
  });

  it('未选中时只给一句总说明', () => {
    const { container } = render(<CoverageDial headings={[0]} coverageDeg={15} />);
    expect(container.querySelector('.cg-dial-copy p')?.textContent)
      .toBe('点亮的格子是已经拍过的方向。点空格，告诉你还差哪边。');
  });
});
