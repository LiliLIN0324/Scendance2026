import { beforeEach, describe, expect, it } from 'vitest';
import { clearAgentDecisions, getAgentDecisions } from './agent-decision-log';
import {
  applySeatMoveCommand, applySeatSwapCommand, chineseSeatNumber, parseSeatMove, parseSeatSwap, resolveSeatGuest,
} from './roster-seat-command';
import type { Roster } from '../../../lib/event-roster';
import type { RosterSeatGuest } from '../../../lib/roster-seating';

/**
 * 「把张三换到第 5 席」这条路的护栏：
 * - 认得出的句子才动座，认不出就当普通聊天（不吞消息）；
 * - 认不出人 / 认出一堆人都不替用户挑；
 * - 换成了才写决策留痕，没换成不伪造「用户否决」。
 */
function guest(over: Partial<RosterSeatGuest> & { id: string; name: string }): RosterSeatGuest {
  return {
    role: '', status: 'registered', optedOut: false, plusOnes: null,
    dietary: '', accessibility: '', ...over,
  };
}
const roster = (...guests: RosterSeatGuest[]): Roster => ({ schemaVersion: 1, dataKind: 'unspecified', guests } as unknown as Roster);
const two = () => roster(guest({ id: 'a', name: '张三' }), guest({ id: 'b', name: '李四' }));

beforeEach(() => clearAgentDecisions());

describe('chineseSeatNumber', () => {
  it('阿拉伯数字与中文数字都认', () => {
    expect(chineseSeatNumber('5')).toBe(5);
    expect(chineseSeatNumber('五')).toBe(5);
    expect(chineseSeatNumber('十')).toBe(10);
    expect(chineseSeatNumber('十五')).toBe(15);
    expect(chineseSeatNumber('二十三')).toBe(23);
    expect(chineseSeatNumber('一百零五')).toBe(105);
  });

  it('认不出或非正数返回 null', () => {
    expect(chineseSeatNumber('abc')).toBeNull();
    expect(chineseSeatNumber('0')).toBeNull();
    expect(chineseSeatNumber('')).toBeNull();
  });
});

describe('parseSeatMove', () => {
  it('认「人 → 席」的几种说法', () => {
    expect(parseSeatMove('把张三换到第5席')).toEqual({ guestName: '张三', seatStart: 5 });
    expect(parseSeatMove('让李四坐第3位')).toEqual({ guestName: '李四', seatStart: 3 });
    expect(parseSeatMove('把王五挪到第五席')).toEqual({ guestName: '王五', seatStart: 5 });
    expect(parseSeatMove('麻烦帮我把张三安排到第 7 个座位')).toEqual({ guestName: '张三', seatStart: 7 });
    expect(parseSeatMove('把赵六换到第十二席')).toEqual({ guestName: '赵六', seatStart: 12 });
  });

  it('认「席 → 人」的说法', () => {
    expect(parseSeatMove('第4席换给赵六')).toEqual({ guestName: '赵六', seatStart: 4 });
    expect(parseSeatMove('第 3 位留给李四')).toEqual({ guestName: '李四', seatStart: 3 });
  });

  it('普通聊天不吞：没有「第 N 席」这类落点就返回 null', () => {
    expect(parseSeatMove('换个说法')).toBeNull();
    expect(parseSeatMove('把方案换到第2版')).toBeNull();
    expect(parseSeatMove('把张三换到第几席？')).toBeNull();
    expect(parseSeatMove('今天天气不错')).toBeNull();
    expect(parseSeatMove('')).toBeNull();
  });
});

describe('resolveSeatGuest', () => {
  const rows = [
    { id: 'a', name: '张三' }, { id: 'b', name: '李四' }, { id: 'c', name: '张三丰' },
  ];

  it('先精确匹配', () => {
    expect(resolveSeatGuest(rows, '李四')).toEqual({ id: 'b', name: '李四' });
  });

  it('精确没有时按包含匹配，唯一才认', () => {
    expect(resolveSeatGuest([{ id: 'c', name: '张三丰' }], '张三')).toEqual({ id: 'c', name: '张三丰' });
  });

  it('对出多个就报不确定，不替用户挑', () => {
    expect(resolveSeatGuest(rows, '张')).toMatchObject({ problem: 'ambiguous' });
  });

  it('对不上就说名单里没有', () => {
    expect(resolveSeatGuest(rows, '王五')).toMatchObject({ problem: 'not-in-roster' });
  });
});

describe('applySeatMoveCommand', () => {
  it('换成：追加改座、给出回执、写进决策留痕', () => {
    const out = applySeatMoveCommand({ message: '把张三换到第4席', roster: two(), seatsSupplied: 4 });
    expect(out.status).toBe('applied');
    expect(out.reply).toBe('张三 换到第 4 席。');
    expect(out.assignments).toEqual([{ guestId: 'a', seatStart: 4 }]);
    expect(out.plan.rows.find(row => row.id === 'a')).toMatchObject({ seatStart: 4, manual: true });
    const decisions = getAgentDecisions();
    expect(decisions).toHaveLength(1);
    expect(decisions[0]).toMatchObject({ kind: 'approved', label: '座位：张三 第 4 席', reason: '把张三换到第4席' });
  });

  it('席被人占着：报没换，且不留痕、不动原席', () => {
    const out = applySeatMoveCommand({ message: '把张三换到第2席', roster: two(), seatsSupplied: 4 });
    expect(out.status).toBe('conflict');
    expect(out.reply).toBe('没换：第 2 席是李四。');
    expect(out.assignments).toEqual([]);
    expect(out.plan.rows.find(row => row.id === 'a')).toMatchObject({ seatStart: 1, manual: false });
    expect(getAgentDecisions()).toHaveLength(0);
  });

  it('超出座位数：说清有几席，不留痕', () => {
    const out = applySeatMoveCommand({ message: '把张三换到第9席', roster: two(), seatsSupplied: 3 });
    expect(out.status).toBe('conflict');
    expect(out.reply).toBe('没换：只有 3 席。');
    expect(getAgentDecisions()).toHaveLength(0);
  });

  it('名单里没这人：如实说，不留痕', () => {
    const out = applySeatMoveCommand({ message: '把王五换到第1席', roster: two(), seatsSupplied: 3 });
    expect(out.status).toBe('not-in-roster');
    expect(out.reply).toBe('名单里没有「王五」。');
    expect(getAgentDecisions()).toHaveLength(0);
  });

  it('对出多个同名近似的人：要求说全名，不猜', () => {
    const out = applySeatMoveCommand({
      message: '把张换到第1席',
      roster: roster(guest({ id: 'a', name: '张三' }), guest({ id: 'c', name: '张三丰' })),
      seatsSupplied: 4,
    });
    expect(out.status).toBe('ambiguous');
    expect(out.reply).toContain('说全名再改');
    expect(getAgentDecisions()).toHaveLength(0);
  });

  it('不是改座句：原样放行，不给回执也不留痕', () => {
    const out = applySeatMoveCommand({ message: '再加两把椅子', roster: two(), seatsSupplied: 4 });
    expect(out).toMatchObject({ status: 'ignored', reply: null, assignments: [] });
    expect(getAgentDecisions()).toHaveLength(0);
  });

  it('在已有改座之上继续改：两次都生效', () => {
    const first = applySeatMoveCommand({ message: '把张三换到第4席', roster: two(), seatsSupplied: 4 });
    const second = applySeatMoveCommand({
      message: '把李四换到第3席', roster: two(), seatsSupplied: 4, assignments: first.assignments,
    });
    expect(second.status).toBe('applied');
    expect(second.assignments).toEqual([{ guestId: 'a', seatStart: 4 }, { guestId: 'b', seatStart: 3 }]);
    expect(second.plan.rows.map(row => row.seatStart)).toEqual([4, 3]);
    expect(getAgentDecisions()).toHaveLength(2);
  });

  it('不来的人不能改座', () => {
    const out = applySeatMoveCommand({
      message: '把甲换到第1席',
      roster: roster(guest({ id: 'x', name: '甲', status: 'declined' })),
      seatsSupplied: 2,
    });
    expect(out.status).toBe('conflict');
    expect(out.reply).toBe('甲 不来，不能改座。');
    expect(getAgentDecisions()).toHaveLength(0);
  });
});

describe('parseSeatSwap', () => {
  it('认两人对调的几种说法', () => {
    expect(parseSeatSwap('把张三和李四换个座')).toEqual({ first: '张三', second: '李四' });
    expect(parseSeatSwap('让张三跟李四互换座位')).toEqual({ first: '张三', second: '李四' });
    expect(parseSeatSwap('张三、李四对调一下座位')).toEqual({ first: '张三', second: '李四' });
    expect(parseSeatSwap('麻烦帮我让王五与赵六换一下座位')).toEqual({ first: '王五', second: '赵六' });
  });

  it('带「第 N 席」的归单人改座，不在两名上猜', () => {
    expect(parseSeatSwap('把张三和李四换到第5席')).toBeNull();
  });

  it('普通聊天不吞：没有两个并列的名字就返回 null', () => {
    expect(parseSeatSwap('把张三换到第5席')).toBeNull();
    expect(parseSeatSwap('再加两把椅子')).toBeNull();
    expect(parseSeatSwap('换个说法')).toBeNull();
    expect(parseSeatSwap('')).toBeNull();
  });
});

describe('applySeatSwapCommand', () => {
  it('换成：两人互换，回执点名各自的新席，留痕记一条', () => {
    const out = applySeatSwapCommand({ message: '把张三和李四换个座', roster: two(), seatsSupplied: 4 });
    expect(out.status).toBe('applied');
    expect(out.reply).toBe('张三和李四互换座位：张三第 2 席，李四第 1 席。');
    expect(out.assignments).toEqual([{ guestId: 'a', swapWith: 'b' }]);
    expect(out.plan.rows.map(row => [row.seatStart, row.manual])).toEqual([[2, true], [1, true]]);
    expect(getAgentDecisions()).toHaveLength(1);
    expect(getAgentDecisions()[0]?.label).toBe('座位：张三 ↔ 李四');
  });

  it('没座的人换不了：说清是谁，两人都不动', () => {
    const out = applySeatSwapCommand({ message: '把张三和李四换个座', roster: two(), seatsSupplied: 1 });
    expect(out.status).toBe('conflict');
    expect(out.reply).toBe('李四 没有座位，换不了。');
    expect(out.plan.rows.map(row => row.seatStart)).toEqual([1, null]);
    expect(out.assignments).toEqual([]);
    expect(getAgentDecisions()).toHaveLength(0);
  });

  it('名单里没有的人：说名字，不猜一个人顶替', () => {
    const out = applySeatSwapCommand({ message: '把张三和王五换个座', roster: two(), seatsSupplied: 4 });
    expect(out.status).toBe('not-in-roster');
    expect(out.reply).toBe('名单里没有「王五」。');
    expect(out.assignments).toEqual([]);
  });

  it('两个说法落到同一个人：说清是同一个人，不去换', () => {
    const out = applySeatSwapCommand({
      message: '把张三和张三丰换个座',
      roster: roster(guest({ id: 'c', name: '张三丰' }), guest({ id: 'b', name: '李四' })),
      seatsSupplied: 4,
    });
    expect(out.status).toBe('conflict');
    expect(out.reply).toBe('「张三」和「张三丰」是同一个人。');
    expect(getAgentDecisions()).toHaveLength(0);
  });

  it('在已有改座之上对调：对调指令接在后面，按顺序生效', () => {
    const first = applySeatMoveCommand({ message: '把张三换到第4席', roster: two(), seatsSupplied: 4 });
    const second = applySeatSwapCommand({
      message: '把张三和李四换个座', roster: two(), seatsSupplied: 4, assignments: first.assignments,
    });
    expect(second.status).toBe('applied');
    expect(second.assignments).toEqual([{ guestId: 'a', seatStart: 4 }, { guestId: 'a', swapWith: 'b' }]);
    expect(second.plan.rows.map(row => row.seatStart)).toEqual([2, 4]);
    expect(getAgentDecisions()).toHaveLength(2);
  });

  it('不是对调句：原样放行，不给回执也不留痕', () => {
    const out = applySeatSwapCommand({ message: '再加两把椅子', roster: two(), seatsSupplied: 4 });
    expect(out).toMatchObject({ status: 'ignored', reply: null, assignments: [] });
    expect(getAgentDecisions()).toHaveLength(0);
  });
});
