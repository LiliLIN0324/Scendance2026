// @vitest-environment jsdom
/**
 * 说明气泡护栏（2026-12-05 第二十二批）。
 *
 * 为什么补：`InfoTip` 在账户、云盘、本机活动、本机模型导入四处挂说明，零测试。
 * 它的价值全在无障碍与关闭行为上：触发器要有可读的名字、图标要对读屏隐藏、
 * 点开后再点能收、失焦要收、Esc 要收。仓库里另有两处**本地** details 版实现
 * （`amap-venue-picker` / `reconstruction-panel`），details 天然没有失焦与 Esc 关闭——
 * 所以这里显式钉住共享实现是「按钮 + role=note」，别被「简化」成 details。
 */
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { InfoTip } from './info-tip';

afterEach(() => {
  cleanup();
});

function setup() {
  const result = render(
    <InfoTip label="团队说明">
      <strong>只有负责人能改团队名</strong>
    </InfoTip>,
  );
  const trigger = result.container.querySelector('.sc-info-trigger') as HTMLButtonElement;
  return { ...result, trigger };
}

describe('InfoTip 说明气泡', () => {
  it('初始关闭：aria-expanded 为 false，说明不进 DOM', () => {
    const { container, trigger } = setup();
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(container.querySelector('[role="note"]')).toBeNull();
    expect(container.textContent).not.toContain('只有负责人能改团队名');
  });

  it('点一下展开：aria-expanded 变 true，说明以 role=note 出现', () => {
    const { container, trigger } = setup();
    fireEvent.click(trigger);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    const pop = container.querySelector('[role="note"]');
    expect(pop).not.toBeNull();
    expect(pop?.textContent).toContain('只有负责人能改团队名');
  });

  it('再点一下收起来', () => {
    const { container, trigger } = setup();
    fireEvent.click(trigger);
    fireEvent.click(trigger);
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(container.querySelector('[role="note"]')).toBeNull();
  });

  it('失焦收起：点开以后焦点走开，说明不该留在屏幕上', () => {
    const { container, trigger } = setup();
    fireEvent.click(trigger);
    fireEvent.blur(trigger);
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(container.querySelector('[role="note"]')).toBeNull();
  });

  it('Esc 收起，其它键不收', () => {
    const { container, trigger } = setup();
    fireEvent.click(trigger);
    fireEvent.keyDown(trigger, { key: 'a' });
    expect(container.querySelector('[role="note"]')).not.toBeNull();
    fireEvent.keyDown(trigger, { key: 'Escape' });
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(container.querySelector('[role="note"]')).toBeNull();
  });

  it('触发器是带名字的 button，图标对读屏隐藏', () => {
    const { container, trigger } = setup();
    expect(trigger.tagName).toBe('BUTTON');
    expect(trigger.getAttribute('type')).toBe('button');
    expect(trigger.getAttribute('aria-label')).toBe('团队说明');
    const icon = trigger.querySelector('.sc-material-symbol');
    expect(icon).not.toBeNull();
    expect(icon?.getAttribute('aria-hidden')).toBe('true');
    expect(container.querySelector('details')).toBeNull();
  });

  it('外层是 .sc-info，说明气泡是 .sc-info-pop（样式挂钩不被改掉）', () => {
    const { container, trigger } = setup();
    expect(container.querySelector('.sc-info')).not.toBeNull();
    fireEvent.click(trigger);
    expect(container.querySelector('.sc-info-pop')?.getAttribute('role')).toBe('note');
  });
});
