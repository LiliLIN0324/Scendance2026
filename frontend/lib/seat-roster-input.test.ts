import { describe, expect, it } from 'vitest';
import { rosterSchema } from './event-roster';
import { buildRoster, parseRosterNames, rosterGuestLimit, rosterIsEmpty } from './seat-roster-input';

/**
 * 名单入口的纯层：切行口径与契约校验。
 * 这些断言不碰 DOM——入口渲染只负责把结果交出去。
 */
describe('parseRosterNames', () => {
  it('一行一人，空行忽略', () => {
    expect(parseRosterNames('张三\n\n李四\n  \n王五').entries.map(entry => entry.name)).toEqual(['张三', '李四', '王五']);
  });

  it('姓名后的角色按制表符 / 中英文逗号 / 竖线 / 两个空格切开', () => {
    const parsed = parseRosterNames('张三\t主桌\n李四,伴娘\n王五，摄影\n赵六 | 主持\n孙七  新人');
    expect(parsed.errors).toEqual([]);
    expect(parsed.entries.map(entry => [entry.name, entry.role])).toEqual([
      ['张三', '主桌'], ['李四', '伴娘'], ['王五', '摄影'], ['赵六', '主持'], ['孙七', '新人'],
    ]);
  });

  it('单个空格不切：英文姓名保持一位', () => {
    expect(parseRosterNames('Mary Jane').entries).toEqual([{ name: 'Mary Jane', role: '' }]);
  });

  it('重名报行号，且不重复收进名单', () => {
    const parsed = parseRosterNames('张三\n李四\n张三');
    expect(parsed.entries.map(entry => entry.name)).toEqual(['张三', '李四']);
    expect(parsed.errors).toEqual(['第 3 行：张三 重复，同名嘉宾只能有一位。']);
  });

  it('姓名超长报行号', () => {
    const parsed = parseRosterNames('甲'.repeat(81));
    expect(parsed.entries).toEqual([]);
    expect(parsed.errors[0]).toContain('姓名最多 80 字');
  });

  it('超过契约上限时报错，不静默截断', () => {
    const text = Array.from({ length: rosterGuestLimit + 1 }, (_, index) => `客${index}`).join('\n');
    const parsed = parseRosterNames(text);
    expect(parsed.entries).toHaveLength(rosterGuestLimit);
    expect(parsed.errors).toHaveLength(1);
  });
});

describe('buildRoster', () => {
  it('走同一份契约：uuid、默认状态、角色可空', () => {
    const roster = buildRoster([{ name: '张三', role: '' }, { name: '李四', role: '伴娘' }]);
    expect(rosterSchema.safeParse(roster).success).toBe(true);
    expect(new Set(roster.guests.map(guest => guest.id)).size).toBe(2);
    expect(roster.guests.map(guest => guest.status)).toEqual(['invited', 'invited']);
    expect(roster.guests[1]?.role).toBe('伴娘');
  });

  it('上限与 rosterSchema 同值：多一位直接拒绝', () => {
    const entries = Array.from({ length: rosterGuestLimit + 1 }, (_, index) => ({ name: `客${index}`, role: '' }));
    expect(() => buildRoster(entries)).toThrow();
  });
});

describe('rosterIsEmpty', () => {
  it('没有名单与空名单等价', () => {
    expect(rosterIsEmpty(null)).toBe(true);
    expect(rosterIsEmpty(buildRoster([]))).toBe(true);
    expect(rosterIsEmpty(buildRoster([{ name: '张三', role: '' }]))).toBe(false);
  });
});
