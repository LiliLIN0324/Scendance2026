// @vitest-environment jsdom

import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { StudioMark, studioMarkFor } from './studio-mark';

afterEach(() => { cleanup(); });

/**
 * 2026-11-29 用户：「我的团队」列表别再拿名字首字当方块（林 / 幕 / 1 / 5）。
 * 这两条钉住：标记只由团队 id 决定（改名不变、编号名也不会退化成「1」），
 * 且渲染出来是几何图形而不是一个字符。
 */
describe('studio mark', () => {
  it('derives the same mark for the same team id, regardless of its name', () => {
    const first = studioMarkFor('50000000-0000-4000-8000-000000000001');
    const again = studioMarkFor('50000000-0000-4000-8000-000000000001');
    expect(again).toEqual(first);
    expect(studioMarkFor('50000000-0000-4000-8000-000000000002')).not.toEqual(first);
  });

  it('renders a shape instead of the first character of the name', () => {
    const { container } = render(<StudioMark teamId="50000000-0000-4000-8000-000000000001"/>);
    const mark = container.querySelector('.sc-account-team-mark') as HTMLElement;
    expect(mark.querySelector('svg')).toBeTruthy();
    expect(mark.textContent).toBe('');
  });
});
