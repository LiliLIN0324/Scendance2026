// @vitest-environment jsdom
/**
 * 左轨状态点语义护栏（2026-12-05 第二十二批）。
 *
 * 为什么补：`railTone` 是「这一格现在什么颜色」的唯一口径，错了会让人误判——
 * 把「出错」显示成「在线」比不显示更糟。`RailLaneDot` 本身在 2026-11-18 已被产品否决
 * 并从左轨撤下（绿点没有产品说明，也不表示未读条数），所以这里只钉语义与渲染契约；
 * 「不得再挂载」的否决护栏在同目录的 `rail-lane-dot.veto.test.ts`（纯 fs 扫描，跑 node 环境）。
 */
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { clearLaneActivity, setLaneActivity, type LaneActivity, type LaneId } from '../lib/lane-status';
import { RailLaneDot, railTone } from './rail-lane-dot';

const LANES: LaneId[] = ['door', 'bingo', 'space', 'material'];
const ACTIVE: LaneActivity[] = ['busy', 'ask', 'warn'];

afterEach(() => {
  for (const lane of LANES) clearLaneActivity(lane, 'probe');
  cleanup();
});

describe('railTone 状态点颜色口径', () => {
  it.each(ACTIVE)('有活动（%s）时原样透传，不看是哪一格、面板开没开', (activity) => {
    for (const lane of LANES) {
      for (const open of [false, true]) {
        expect(railTone(lane, activity, open), `${lane}/${open}`).toBe(activity);
      }
    }
  });

  it('没事干时：活动这一格恒在线', () => {
    expect(railTone('door', 'idle', false)).toBe('ok');
    expect(railTone('door', 'idle', true)).toBe('ok');
  });

  it('没事干时：其它格子面板开着算在线，关着就是休眠', () => {
    for (const lane of LANES.filter((candidate) => candidate !== 'door')) {
      expect(railTone(lane, 'idle', false), lane).toBe('idle');
      expect(railTone(lane, 'idle', true), lane).toBe('ok');
    }
  });
});

describe('RailLaneDot 渲染', () => {
  it('休眠不画点：不给颜色，也不留一个点不动的空角标', () => {
    const { container } = render(<RailLaneDot lane="space" />);
    expect(container.innerHTML).toBe('');
  });

  it.each(['ok', 'busy', 'ask', 'warn'] as const)('tone=%s 时画 is-%s 的点，且对读屏隐藏', (tone) => {
    const { container } = render(<RailLaneDot lane="space" tone={tone} />);
    const dot = container.querySelector('.sc-rail-dot');
    expect(dot?.className).toBe(`sc-rail-dot is-${tone}`);
    expect(dot?.getAttribute('aria-hidden')).toBe('true');
  });

  it('跟随实时状态：报上活儿就亮，撤了活儿就收回', () => {
    const { container } = render(<RailLaneDot lane="space" />);
    expect(container.innerHTML).toBe('');

    act(() => {
      setLaneActivity('space', 'probe', 'busy');
    });
    expect(container.querySelector('.sc-rail-dot')?.className).toBe('sc-rail-dot is-busy');

    act(() => {
      clearLaneActivity('space', 'probe');
    });
    expect(container.innerHTML).toBe('');
  });

  it('出错必须爆红，不能被「面板开着」的在线绿盖住', () => {
    act(() => {
      setLaneActivity('space', 'probe', 'warn');
    });
    const { container } = render(<RailLaneDot lane="space" open />);
    expect(container.querySelector('.sc-rail-dot')?.className).toBe('sc-rail-dot is-warn');
  });

  it('显式 tone 优先于实时状态', () => {
    act(() => {
      setLaneActivity('space', 'probe', 'busy');
    });
    const { container } = render(<RailLaneDot lane="space" tone="ask" />);
    expect(container.querySelector('.sc-rail-dot')?.className).toBe('sc-rail-dot is-ask');
  });
});
