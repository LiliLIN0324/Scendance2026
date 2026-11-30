// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { INITIAL_LAYOUT } from '../lib/initial-layout';
import type { PlanVenueOption } from '../lib/plan-venue-options';
import * as planFlow from './plan-flow';
import {
  PlanHome,
  isPlanHome,
  planGenerateFromDraft,
  planGenerateSentence,
  planHeardStatus,
  planSelectionFromText,
} from './plan-flow';

afterEach(() => { cleanup(); });

const SCAN: PlanVenueOption = {
  id: 'scan:1',
  label: '实景扫描 11/08',
  phrase: '30×20 米',
  length: 30,
  depth: 20,
  source: 'scan',
  assetId: '1',
};

describe('plan flow v2', () => {
  it('keeps the example row out of the home — it lives above the composer', () => {
    render(<PlanHome onGenerate={vi.fn()} />);
    // 例句只在输入框上方那一格出现，首页里不再自带一组例句卡。
    expect(screen.queryByRole('group', { name: '需求例句' })).toBeNull();
    expect(screen.queryByRole('button', { name: '发布会' })).toBeNull();
    expect(screen.getByRole('button', { name: '生成方案' }).getAttribute('aria-disabled')).toBe('true');
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('echoes a partial draft and asks for what is missing', () => {
    render(<PlanHome draft="30 人圆桌晚宴" onGenerate={vi.fn()} />);
    expect(screen.queryByRole('group', { name: '需求例句' })).toBeNull();
    expect(screen.getByRole('status').textContent).toBe('30 人 · 圆桌晚宴 · 还差场地多大');
    expect(screen.getByRole('button', { name: '生成方案' }).getAttribute('aria-disabled')).toBe('true');
  });

  it('enables generate from a complete draft sentence', () => {
    const onGenerate = vi.fn();
    render(<PlanHome draft="80 人发布会，室内 12×9" onGenerate={onGenerate} />);
    expect(screen.getByRole('status').textContent).toBe('已听懂：80 人 · 发布会 · 室内 12×9');
    expect(screen.getByRole('button', { name: '生成方案' }).getAttribute('aria-disabled')).toBe('false');
    fireEvent.click(screen.getByRole('button', { name: '生成方案' }));
    expect(onGenerate).toHaveBeenCalledWith('80 人发布会，室内 12×9，出方案');
  });

  it('keeps real scanned venues behind adjust and generates from their real size', () => {
    const onGenerate = vi.fn();
    render(<PlanHome draft="80 人发布会" venues={[SCAN]} onGenerate={onGenerate} />);
    // 场地候选收在纠偏里，不铺首页。
    expect(screen.queryByRole('button', { name: '实景扫描 11/08 30×20 米' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '改场地或人数' }));
    fireEvent.click(screen.getByRole('button', { name: '实景扫描 11/08 30×20 米' }));
    expect(screen.getByRole('status').textContent).toBe('已听懂：80 人 · 发布会 · 30×20 米');
    fireEvent.click(screen.getByRole('button', { name: '生成方案' }));
    expect(onGenerate).toHaveBeenCalledWith('80 人发布会，30×20 米，出方案');
  });

  it('offers only the custom size when no real venue exists', () => {
    render(<PlanHome draft="80 人发布会" onGenerate={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: '改场地或人数' }));
    expect(screen.getByRole('button', { name: '自定义场地' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /实景扫描/ })).toBeNull();
    expect(screen.getByLabelText('人数（人）')).toBeTruthy();
  });

  it('opens adjust when generate is pressed too early', () => {
    render(<PlanHome onGenerate={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: '生成方案' }));
    expect(screen.getByRole('status').textContent).toBe('先补齐活动类型、场地多大、人数，再生成方案。');
    expect(screen.getByRole('button', { name: '自定义场地' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '收起选项' })).toBeTruthy();
  });

  it('supports custom venue and headcount inside adjust', () => {
    const onGenerate = vi.fn();
    render(<PlanHome draft="品牌快闪" onGenerate={onGenerate} />);
    fireEvent.click(screen.getByRole('button', { name: '改场地或人数' }));
    fireEvent.click(screen.getByRole('button', { name: '自定义场地' }));
    fireEvent.change(screen.getByLabelText('场地宽度（米）'), { target: { value: '16' } });
    fireEvent.change(screen.getByLabelText('场地深度（米）'), { target: { value: '10' } });
    fireEvent.change(screen.getByLabelText('人数（人）'), { target: { value: '200' } });
    expect(screen.getByRole('status').textContent).toBe('已听懂：200 人 · 品牌快闪 · 16×10 米');
    fireEvent.click(screen.getByRole('button', { name: '生成方案' }));
    expect(onGenerate).toHaveBeenCalledWith('200 人品牌快闪，16×10 米，出方案');
  });

  it('parses draft helpers and keeps generate sentence helpers', () => {
    expect(planSelectionFromText('80 人发布会，室内 12×9')).toMatchObject({
      activityPhrase: '发布会',
      venuePhrase: '室内 12×9',
      customVenue: true,
      venueWidth: '12',
      venueDepth: '9',
      headcount: 80,
      ready: true,
      heardParts: ['80 人', '发布会', '室内 12×9'],
    });
    expect(planSelectionFromText('30 人圆桌晚宴')).toMatchObject({
      activityPhrase: '圆桌晚宴',
      missing: ['场地多大'],
      ready: false,
    });
    expect(planSelectionFromText('80 人发布会，30×20 米')).toMatchObject({
      venuePhrase: '30×20 米',
      ready: true,
    });
    expect(planHeardStatus(['30 人', '圆桌晚宴'], ['场地多大'])).toBe('30 人 · 圆桌晚宴 · 还差场地多大');
    expect(planGenerateFromDraft('80 人发布会，室内 12×9')).toBe('80 人发布会，室内 12×9，出方案');
    expect(planGenerateSentence('发布会', '室内 12×9', 80)).toBe('80 人发布会，室内 12×9，出方案');
  });

  it('no longer ships the hard-coded activity/venue/headcount presets', () => {
    // 2026-11-30 用户拍板：编出来的搭配不摆；场地候选改从真实扫描派生。
    expect(Object.keys(planFlow)).not.toContain('PLAN_ACTIVITIES');
    expect(Object.keys(planFlow)).not.toContain('PLAN_VENUES');
    expect(Object.keys(planFlow)).not.toContain('PLAN_HEADCOUNTS');
  });

  it('shows the home only before a plan exists', () => {
    expect(isPlanHome('empty', INITIAL_LAYOUT, false)).toBe(true);
    expect(isPlanHome('planProposed', INITIAL_LAYOUT, true)).toBe(false);
    expect(isPlanHome('empty', { ...INITIAL_LAYOUT, width: 12 }, false)).toBe(false);
    expect(isPlanHome('generating', INITIAL_LAYOUT, false)).toBe(false);
  });
});
