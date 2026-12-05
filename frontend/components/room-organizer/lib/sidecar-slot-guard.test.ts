import { describe, expect, it } from 'vitest';
import { suggestionSlotBlockReason } from './sidecar-slot-guard';

/**
 * 第四十二批护栏：业务槽没读完时不能在「没有活动安排」的前提下给建议。
 * 毛病在 `activity-task-workspace` 的 `currentInput`：它直接取 `operationsResolution.data`，
 * pending / missing 时都是 undefined，于是建议是在空清单上算出来的，用户不知情。
 */
describe('业务槽给建议前的前置判断', () => {
  it('pending 拦下并说明是在读取，不是「没有」', () => {
    const reason = suggestionSlotBlockReason('pending');
    expect(reason).toContain('还在读取');
    expect(reason).toContain('没有按空清单生成');
  });

  it('missing 拦下并指向核对，不冒充空清单', () => {
    const reason = suggestionSlotBlockReason('missing');
    expect(reason).toContain('没找到');
    expect(reason).toContain('没有按空清单生成');
  });

  it('record 与旧整包回落都放行', () => {
    expect(suggestionSlotBlockReason('record')).toBeNull();
    expect(suggestionSlotBlockReason('fallback-legacy')).toBeNull();
  });

  it('两句都是给人看的话，不夹错误码或 JSON', () => {
    for (const status of ['pending', 'missing'] as const) {
      const reason = suggestionSlotBlockReason(status) ?? '';
      expect(reason.length).toBeLessThan(60);
      expect(reason).not.toMatch(/[{}\[\]]|undefined|null|Zod/i);
    }
  });
});
