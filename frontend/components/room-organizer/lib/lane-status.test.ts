/**
 * 左轨状态点护栏（2026-12-05 第十二批）。
 *
 * 为什么补：`lane-status.ts` 零测试，而它决定用户看到的「这条线有没有活儿」。
 * 两条口径一旦坏掉都会误导人：
 * - 严重度排序坏了 → 出错被「在跑」盖住，用户以为它还好好活着；
 * - 来源隔离坏了 → 一个来源撤活儿把别人的状态点也撤了，或者一个来源的活儿撤不掉。
 *
 * 状态是模块级单例，所以每个用例都重置模块。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LaneActivity, LaneId } from './lane-status';

type Lanes = typeof import('./lane-status');

async function freshLanes(): Promise<Lanes> {
  vi.resetModules();
  return import('./lane-status');
}

const LANES: LaneId[] = ['door', 'bingo', 'space', 'material'];

beforeEach(() => {
  vi.resetModules();
});

describe('getLaneActivity', () => {
  it('初始四格都是 idle 且没有人话备注', async () => {
    const lanes = await freshLanes();
    for (const lane of LANES) {
      expect(lanes.getLaneActivity(lane)).toEqual({ activity: 'idle', note: '' });
    }
  });

  it('报活儿后状态点与备注都带出来', async () => {
    const lanes = await freshLanes();
    lanes.setLaneActivity('space', 'env', 'busy', '正在取回环境');
    expect(lanes.getLaneActivity('space')).toEqual({ activity: 'busy', note: '正在取回环境' });
  });

  it('一条线的变化不影响另一条线', async () => {
    const lanes = await freshLanes();
    lanes.setLaneActivity('bingo', 'bingo', 'ask', '等你确认');
    expect(lanes.getLaneActivity('bingo').activity).toBe('ask');
    expect(lanes.getLaneActivity('space').activity).toBe('idle');
    expect(lanes.getLaneActivity('material').activity).toBe('idle');
    expect(lanes.getLaneActivity('door').activity).toBe('idle');
  });

  it('同一来源重复报活儿是覆盖而不是叠加', async () => {
    const lanes = await freshLanes();
    lanes.setLaneActivity('space', 'env', 'busy', '在跑');
    lanes.setLaneActivity('space', 'env', 'idle', '');
    expect(lanes.getLaneActivity('space')).toEqual({ activity: 'idle', note: '' });
    lanes.clearLaneActivity('space', 'env');
    expect(lanes.getLaneActivity('space')).toEqual({ activity: 'idle', note: '' });
  });
});

describe('严重度排序', () => {
  it('出错 > 在跑：出错必须爆红，不能被「在跑」盖住', async () => {
    const lanes = await freshLanes();
    lanes.setLaneActivity('space', 'env', 'busy', '在跑');
    lanes.setLaneActivity('space', 'gen', 'warn', '生成失败');
    expect(lanes.getLaneActivity('space')).toEqual({ activity: 'warn', note: '生成失败' });
  });

  it('在跑 > 等你确认', async () => {
    const lanes = await freshLanes();
    lanes.setLaneActivity('material', 'a', 'ask', '等确认');
    lanes.setLaneActivity('material', 'b', 'busy', '在跑');
    expect(lanes.getLaneActivity('material')).toEqual({ activity: 'busy', note: '在跑' });
  });

  it('等你确认 > 没事干', async () => {
    const lanes = await freshLanes();
    lanes.setLaneActivity('material', 'a', 'idle', '');
    lanes.setLaneActivity('material', 'b', 'ask', '等确认');
    expect(lanes.getLaneActivity('material')).toEqual({ activity: 'ask', note: '等确认' });
  });

  it('全量排序：四档同格时取最严重的一档及其备注', async () => {
    const lanes = await freshLanes();
    const order: LaneActivity[] = ['idle', 'ask', 'busy', 'warn'];
    for (const activity of order) {
      lanes.setLaneActivity('door', activity, activity, `备注 ${activity}`);
    }
    expect(lanes.getLaneActivity('door')).toEqual({ activity: 'warn', note: '备注 warn' });
  });
});

describe('来源隔离', () => {
  it('谁报谁撤：撤自己的不动别人的', async () => {
    const lanes = await freshLanes();
    lanes.setLaneActivity('space', 'env', 'busy', '环境在跑');
    lanes.setLaneActivity('space', 'gen', 'ask', '生成待确认');
    // 环境那摊撤了，但生成还在等确认 → 状态点不能跟着灭。
    lanes.clearLaneActivity('space', 'env');
    expect(lanes.getLaneActivity('space')).toEqual({ activity: 'ask', note: '生成待确认' });
  });

  it('最严重的那个撤掉后回落到次严重，而不是直接熄灭', async () => {
    const lanes = await freshLanes();
    lanes.setLaneActivity('space', 'gen', 'warn', '生成失败');
    lanes.setLaneActivity('space', 'env', 'busy', '环境在跑');
    lanes.clearLaneActivity('space', 'gen');
    expect(lanes.getLaneActivity('space')).toEqual({ activity: 'busy', note: '环境在跑' });
  });

  it('全部撤完回到 idle 且备注清空', async () => {
    const lanes = await freshLanes();
    lanes.setLaneActivity('space', 'gen', 'warn', '生成失败');
    lanes.setLaneActivity('space', 'env', 'busy', '环境在跑');
    lanes.clearLaneActivity('space', 'gen');
    lanes.clearLaneActivity('space', 'env');
    expect(lanes.getLaneActivity('space')).toEqual({ activity: 'idle', note: '' });
  });

  it('撤一个没报过的来源是无操作：不通知订阅者，也不碰别人的状态', async () => {
    const lanes = await freshLanes();
    const listener = vi.fn();
    lanes.subscribeLaneActivity(listener);
    lanes.setLaneActivity('space', 'env', 'busy', '在跑');
    listener.mockClear();

    lanes.clearLaneActivity('space', 'never-reported');
    expect(listener).not.toHaveBeenCalled();
    expect(lanes.getLaneActivity('space')).toEqual({ activity: 'busy', note: '在跑' });
  });
});

describe('订阅', () => {
  it('报活儿与撤活儿都通知订阅者', async () => {
    const lanes = await freshLanes();
    const listener = vi.fn();
    lanes.subscribeLaneActivity(listener);
    lanes.setLaneActivity('bingo', 'bingo', 'busy', '在跑');
    lanes.clearLaneActivity('bingo', 'bingo');
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('只读不通知', async () => {
    const lanes = await freshLanes();
    const listener = vi.fn();
    lanes.subscribeLaneActivity(listener);
    lanes.getLaneActivity('door');
    expect(listener).not.toHaveBeenCalled();
  });

  it('取消订阅后不再通知，别的订阅者不受影响', async () => {
    const lanes = await freshLanes();
    const first = vi.fn();
    const second = vi.fn();
    const unsubscribe = lanes.subscribeLaneActivity(first);
    lanes.subscribeLaneActivity(second);
    unsubscribe();
    lanes.setLaneActivity('bingo', 'bingo', 'ask', '等确认');
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });
});
