// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { AholoGuideCard } from './aholo-guide-card';

/**
 * AGENTS.md §九 第 2 类：免责声明（「可能不准 / 可能不稳」）默认不写，
 * 也不放进教程卡的常驻尾注。能力边界（不参与碰撞、不能当重建素材）不是免责，
 * 按 §九「必须保留」继续留一句。
 *
 * 按位置断言：世界生成卡打开后**没有**脚注；重建卡脚注仍在。
 */
describe('AholoGuideCard 教程卡尾注', () => {
  afterEach(() => cleanup());

  it('空间生成：步骤里说清适用范围，卡底不再挂免责声明', () => {
    render(<AholoGuideCard world />);
    fireEvent.click(screen.getByRole('button', { name: '生成教程' }));
    const card = screen.getByRole('dialog');
    // 适用范围收在步骤①里，一句说清（§九 第 5 类：同一句不重复）
    expect(card.textContent).toContain('室内场景效果最佳');
    // 免责声明与 Beta 字样不再出现
    expect(card.textContent).not.toContain('质量可能不稳');
    expect(card.textContent).not.toContain('Beta');
    expect(card.querySelector('.sc-aholo-guide-foot')).toBeNull();
  });

  it('真实场地重建：能力边界脚注仍在（不能当重建素材）', () => {
    render(<AholoGuideCard recon />);
    fireEvent.click(screen.getByRole('button', { name: '生成教程' }));
    const foot = screen.getByRole('dialog').querySelector('.sc-aholo-guide-foot');
    expect(foot?.textContent).toBe('只用来圈范围，不能当重建素材。');
  });
});
