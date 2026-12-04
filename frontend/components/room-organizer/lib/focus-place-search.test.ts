// @vitest-environment jsdom
/**
 * focusPlaceSearch：把焦点交回画布左上角的搜地点输入框，不自动填、不自动搜。
 * 找不到输入框（面板收起 / 尚未挂载）时返回 false，调用方不需要报错。
 */
import { afterEach, describe, expect, it } from 'vitest';
import { focusPlaceSearch } from './focus-place-search';

afterEach(() => {
  document.body.innerHTML = '';
});

describe('focusPlaceSearch', () => {
  it('输入框已挂载 → 聚焦并选中，返回 true', () => {
    const input = document.createElement('input');
    input.dataset.testid = 'outdoor-place-search-input';
    document.body.appendChild(input);

    expect(focusPlaceSearch()).toBe(true);
    expect(document.activeElement).toBe(input);
  });

  it('输入框不存在（面板收起）→ 返回 false，不抛错', () => {
    expect(focusPlaceSearch()).toBe(false);
  });
});
