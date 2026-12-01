import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { clearAgentDecisions, getAgentDecisions } from './agent-decision-log';
import { clearSeatRoster, getSeatAssignments, getSeatChanges, getSeatRoster, setSeatRoster, takeSeatMoveReply } from './seat-roster-store';
import type { Roster } from '../../../lib/event-roster';

/**
 * 名单来源（发送口用的那份快照）：
 * - 没名单时把话原样放过（交给模型），不假装能改座；
 * - 换名单就把人工改座清掉（新名单重新自动排，旧改座不再作数）；
 * - 换成才推进改座列表并留痕，没换成只回一句话。
 */
const roster = (guests: Roster['guests']): Roster => ({ schemaVersion: 1, dataKind: 'unspecified', guests } as unknown as Roster);
const two = roster([
  { id: 'a', name: '张三', role: '', status: 'registered', optedOut: false, plusOnes: null, dietary: '', accessibility: '' },
  { id: 'b', name: '李四', role: '', status: 'registered', optedOut: false, plusOnes: null, dietary: '', accessibility: '' },
] as Roster['guests']);

beforeEach(() => {
  clearSeatRoster();
  clearAgentDecisions();
});
afterEach(() => clearSeatRoster());

describe('getSeatAssignments 快照稳定性', () => {
  it('同一份快照反复读：返回同一个引用（useSyncExternalStore 的硬要求）', () => {
    setSeatRoster({ roster: two, seatsSupplied: 4 });
    takeSeatMoveReply('把张三换到第4席');
    const first = getSeatAssignments();
    // 同一次改写之后连续读三次，引用必须同一个——否则 React 判「store 变了」，渲染成死循环。
    expect(getSeatAssignments()).toBe(first);
    expect(getSeatAssignments()).toBe(first);
    expect(first).toEqual([{ guestId: 'a', seatStart: 4 }]);
  });

  it('`changes` 被替换后才重算：内容更新、引用也换', () => {
    setSeatRoster({ roster: two, seatsSupplied: 4 });
    takeSeatMoveReply('把张三换到第4席');
    const before = getSeatAssignments();
    takeSeatMoveReply('把李四换到第3席');
    const after = getSeatAssignments();
    expect(after).not.toBe(before);
    expect(after).toEqual([{ guestId: 'a', seatStart: 4 }, { guestId: 'b', seatStart: 3 }]);
    // 换名单：改座清空，缓存跟着换成新的空数组，而不是继续发旧的那一份。
    setSeatRoster({ roster: two, seatsSupplied: 4 });
    const cleared = getSeatAssignments();
    expect(cleared).not.toBe(after);
    expect(cleared).toEqual([]);
    expect(getSeatAssignments()).toBe(cleared);
  });
});

describe('takeSeatMoveReply', () => {
  it('没有名单：不是改座，返回 null（原路交给模型）', () => {
    expect(getSeatRoster()).toBeNull();
    expect(takeSeatMoveReply('把张三换到第4席')).toBeNull();
    expect(getAgentDecisions()).toHaveLength(0);
  });

  it('换了名单：座位重排，旧的人工改座不作数', () => {
    setSeatRoster({ roster: two, seatsSupplied: 4 });
    expect(takeSeatMoveReply('把张三换到第4席')).toBe('张三 换到第 4 席。');
    expect(getSeatAssignments()).toEqual([{ guestId: 'a', seatStart: 4 }]);
    setSeatRoster({ roster: two, seatsSupplied: 4 });
    expect(getSeatAssignments()).toEqual([]);
  });

  it('换成：回执一句、改座列表推进、留痕记一条', () => {
    setSeatRoster({ roster: two, seatsSupplied: 4 });
    expect(takeSeatMoveReply('把李四换到第3席')).toBe('李四 换到第 3 席。');
    expect(getSeatAssignments()).toEqual([{ guestId: 'b', seatStart: 3 }]);
    expect(getAgentDecisions()).toHaveLength(1);
    expect(getAgentDecisions()[0]?.label).toBe('座位：李四 第 3 席');
  });

  it('没换成：回执说清原因，改座列表与留痕都不动', () => {
    setSeatRoster({ roster: two, seatsSupplied: 4 });
    expect(takeSeatMoveReply('把张三换到第2席')).toBe('没换：第 2 席是李四。');
    expect(getSeatAssignments()).toEqual([]);
    expect(getAgentDecisions()).toHaveLength(0);
  });

  it('不是改座句：返回 null，不当成改座', () => {
    setSeatRoster({ roster: two, seatsSupplied: 4 });
    expect(takeSeatMoveReply('再加两把椅子')).toBeNull();
    expect(getSeatAssignments()).toEqual([]);
  });

  it('座位数取整并夹到非负：负数当 0，改座会报越界', () => {
    setSeatRoster({ roster: two, seatsSupplied: -5 });
    expect(getSeatRoster()?.seatsSupplied).toBe(0);
    expect(takeSeatMoveReply('把张三换到第1席')).toBe('没换：只有 0 席。');
  });

  it('两人对调走同一个发送口：回执进对话流，对调记成一条指令', () => {
    setSeatRoster({ roster: two, seatsSupplied: 4 });
    expect(takeSeatMoveReply('把张三和李四换个座')).toBe('张三和李四互换座位：张三第 2 席，李四第 1 席。');
    expect(getSeatChanges()).toEqual([{ guestId: 'a', swapWith: 'b' }]);
    // 对调不是单人改座，不入改座列表（免得被当成两条互撞的改名重放）。
    expect(getSeatAssignments()).toEqual([]);
    expect(getAgentDecisions()).toHaveLength(1);
  });

  it('对调之后再改单人座：按发生顺序重放', () => {
    setSeatRoster({ roster: two, seatsSupplied: 4 });
    takeSeatMoveReply('把张三和李四换个座');
    expect(takeSeatMoveReply('把李四换到第4席')).toBe('李四 换到第 4 席。');
    expect(getSeatChanges()).toEqual([{ guestId: 'a', swapWith: 'b' }, { guestId: 'b', seatStart: 4 }]);
    expect(getAgentDecisions()).toHaveLength(2);
  });
});
