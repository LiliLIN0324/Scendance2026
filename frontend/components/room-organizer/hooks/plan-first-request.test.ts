import { describe, expect, it } from 'vitest';
import { wantsPlanFirst } from './use-outdoor-agent-workflow';

/**
 * P2-4：「计划先行」只认用户明说。
 *
 * 框架 §3 要删的是「每个普通动作都要求批准计划」，不是用户自己要看计划。
 * 这组用例钉住门槛：普通布置请求一律不命中，用户显式索取才命中。
 */
describe('wantsPlanFirst', () => {
  it('用户显式索取计划时命中', () => {
    expect(wantsPlanFirst('先给我一份计划')).toBe(true);
    expect(wantsPlanFirst('先看看计划再动手')).toBe(true);
    expect(wantsPlanFirst('先出个计划')).toBe(true);
    expect(wantsPlanFirst('先拟一下分区计划，再确认')).toBe(true);
    expect(wantsPlanFirst('先把计划写好等我批准')).toBe(true);
  });

  it('普通布置与查询请求不命中（不把「先看计划」变成「直接动手」的默认闸）', () => {
    expect(wantsPlanFirst('放2把椅子')).toBe(false);
    expect(wantsPlanFirst('出方案')).toBe(false);
    expect(wantsPlanFirst('排一下流线')).toBe(false);
    expect(wantsPlanFirst('按当前场地重新安排45人讲座')).toBe(false);
    expect(wantsPlanFirst('这个计划怎么排的？')).toBe(false);
    expect(wantsPlanFirst('再加2把椅子')).toBe(false);
  });
});
