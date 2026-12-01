import { describe, expect, it } from 'vitest';
import { applySeatAssignments, applySeatSwap, checkSeatSupply, planRosterSeats, replaySeatChanges, type RosterSeatGuest } from './roster-seating';
import type { Roster } from './event-roster';

/**
 * P4 护栏：每位出席者要么有位、要么有明确原因；人数与座位对得上。
 * 用真实名单模型的字段（`status` 里是 `noShow`，不是 `no_show`），
 * 免得纯函数层和上传名单各说各话。
 */
function guest(over: Partial<RosterSeatGuest> & { id: string }): RosterSeatGuest {
  return {
    name: over.id, role: '', status: 'invited', optedOut: false,
    plusOnes: null, dietary: '', accessibility: '', ...over,
  };
}
const roster = (guests: RosterSeatGuest[]): Roster => ({ schemaVersion: 1, dataKind: 'unspecified', guests } as unknown as Roster);

describe('planRosterSeats', () => {
  it('座位够：人人有位，给出起始席号，空座如实计数', () => {
    const out = planRosterSeats(roster([guest({ id: 'g1' }), guest({ id: 'g2' })]), 3);
    expect(out.rows.map(row => row.seated)).toEqual([true, true]);
    expect(out.rows.map(row => row.seatStart)).toEqual([1, 2]);
    expect(out.rows.every(row => row.reason === null)).toBe(true);
    expect(out).toMatchObject({ headsExpected: 2, headsSeated: 2, headsUnseated: 0, seatsIdle: 1 });
  });

  it('座位不够：没位的人带 no-seat，不沉默', () => {
    const out = planRosterSeats(roster([guest({ id: 'g1' }), guest({ id: 'g2' })]), 1);
    expect(out.rows[0]).toMatchObject({ seated: true, reason: null, heads: 1, seatStart: 1 });
    expect(out.rows[1]).toMatchObject({ seated: false, reason: 'no-seat', heads: 1, seatStart: null });
    expect(out.headsUnseated).toBe(1);
    expect(out.seatsIdle).toBe(0);
  });

  it('随行人数整体占位：一组座不够就整组不安排，席号接着往后数', () => {
    const out = planRosterSeats(roster([guest({ id: 'family', plusOnes: 1 }), guest({ id: 'solo' })]), 3);
    expect(out.rows[0]).toMatchObject({ seated: true, heads: 2, seatStart: 1 });
    // 第二组占 2 席，从第 3 席起
    expect(out.rows[1]).toMatchObject({ seated: true, heads: 1, seatStart: 3 });
    expect(out.seatsIdle).toBe(0);
  });

  it('随行组放不下时整组 no-seat，座位留给后面的单人', () => {
    const out = planRosterSeats(roster([guest({ id: 'family', plusOnes: 2 }), guest({ id: 'solo' })]), 2);
    expect(out.rows[0]).toMatchObject({ seated: false, reason: 'no-seat', heads: 3 });
    expect(out.rows[1]).toMatchObject({ seated: true, reason: null, heads: 1 });
    expect(out.headsSeated).toBe(1);
    expect(out.headsUnseated).toBe(3);
    expect(out.seatsIdle).toBe(1);
  });

  it('不来的人各有原因、不占座、不计数，并按原因归组', () => {
    const out = planRosterSeats(roster([
      guest({ id: 'declined', name: '甲', status: 'declined' }),
      guest({ id: 'out', name: '乙', optedOut: true, status: 'invited' }),
      guest({ id: 'absent', name: '丙', status: 'noShow' }),
      guest({ id: 'wait', name: '丁', status: 'waitlisted' }),
      guest({ id: 'here', name: '戊', status: 'attended' }),
    ]), 5);
    expect(out.rows.map(row => row.reason)).toEqual(['declined', 'opted-out', 'no-show', 'waitlisted', null]);
    expect(out.notAttending).toEqual({ declined: ['甲'], 'opted-out': ['乙'], 'no-show': ['丙'], waitlisted: ['丁'] });
    expect(out.headsExpected).toBe(1);
    expect(out.headsSeated).toBe(1);
    expect(out.seatsIdle).toBe(4);
  });

  it('退出旗标优先于状态：status 还是 registered 也不排座', () => {
    const out = planRosterSeats(roster([guest({ id: 'g1', optedOut: true, status: 'registered' })]), 3);
    expect(out.rows[0]).toMatchObject({ seated: false, reason: 'opted-out', heads: 0 });
    expect(out.seatsIdle).toBe(3);
  });

  it('随行人数计入人头，null 按本人一人算', () => {
    const out = planRosterSeats(roster([guest({ id: 'a', plusOnes: 1 }), guest({ id: 'b' })]), 10);
    expect(out.headsExpected).toBe(3);
    expect(out.rows.map(row => row.heads)).toEqual([2, 1]);
  });

  it('空名册与没有名册都给空结果，不抛错', () => {
    expect(planRosterSeats(roster([]), 4)).toMatchObject({ rows: [], headsExpected: 0, seatsIdle: 4 });
    expect(planRosterSeats(null, 4)).toMatchObject({ rows: [], headsExpected: 0, seatsIdle: 4 });
    expect(planRosterSeats(undefined, -2).seatsPlanned).toBe(0);
  });

  it('饮食、无障碍与身份随人带出，交场时不用再回读名册', () => {
    const out = planRosterSeats(roster([guest({ id: 'g1', role: '主桌', dietary: '素食', accessibility: '轮椅通道' })]), 1);
    expect(out.rows[0]).toMatchObject({ role: '主桌', dietary: '素食', accessibility: '轮椅通道' });
  });
});

describe('checkSeatSupply', () => {
  const three = planRosterSeats(roster([guest({ id: 'a' }), guest({ id: 'b', plusOnes: 1 })]), 10);

  it('座数与应到人数相等时判 matched，不补不减', () => {
    expect(checkSeatSupply(three, 3)).toMatchObject({ seatsSupplied: 3, headsExpected: 3, gap: 0, verdict: 'matched', seatsToAdd: 0 });
  });

  it('座不够时判 short，并给出要补的席数（含随行）', () => {
    expect(checkSeatSupply(three, 1)).toMatchObject({ gap: -2, verdict: 'short', seatsToAdd: 2 });
  });

  it('座多时判 idle，但不算异常也不要求减座', () => {
    expect(checkSeatSupply(three, 8)).toMatchObject({ gap: 5, verdict: 'idle', seatsToAdd: 0 });
  });

  it('没人来时不因「摆了座」就判 matched，如实报空座', () => {
    const nobody = planRosterSeats(roster([guest({ id: 'x', status: 'declined' })]), 0);
    expect(checkSeatSupply(nobody, 0)).toMatchObject({ headsExpected: 0, gap: 0, verdict: 'matched' });
    expect(checkSeatSupply(nobody, 4)).toMatchObject({ headsExpected: 0, gap: 4, verdict: 'idle' });
  });

  it('供给数归一：负数/小数/NaN 都当 0，不猜', () => {
    expect(checkSeatSupply(three, -3).seatsSupplied).toBe(0);
    expect(checkSeatSupply(three, 2.9).seatsSupplied).toBe(2);
    expect(checkSeatSupply(three, Number.NaN).seatsSupplied).toBe(0);
    expect(checkSeatSupply(three, Number.NaN).verdict).toBe('short');
  });

  it('与 planRosterSeats 接得上：未座人数与缺座数同源', () => {
    const tight = planRosterSeats(roster([guest({ id: 'a' }), guest({ id: 'b' })]), 1);
    expect(checkSeatSupply(tight, 1).seatsToAdd).toBe(tight.headsUnseated);
  });
});

describe('applySeatAssignments（对话里改座）', () => {
  const two = () => planRosterSeats(roster([guest({ id: 'a', name: '张三' }), guest({ id: 'b', name: '李四' })]), 4);

  it('改到空席：记成用户改的，旧席空出', () => {
    const plan = applySeatAssignments(two(), [{ guestId: 'a', seatStart: 4 }]);
    expect(plan.rows[0]).toMatchObject({ seatStart: 4, seated: true, manual: true });
    expect(plan.rows[1]).toMatchObject({ seatStart: 2, manual: false });
    expect(plan.conflicts).toEqual([]);
    expect(plan.seatsIdle).toBe(2);
  });

  it('目标席被占：报冲突并点名占着的人，原席不动（不踢人）', () => {
    const plan = applySeatAssignments(two(), [{ guestId: 'a', seatStart: 2 }]);
    expect(plan.rows[0]).toMatchObject({ seatStart: 1, manual: false });
    expect(plan.conflicts).toEqual([{ guestId: 'a', name: '张三', seatStart: 2, reason: 'occupied', occupiedBy: '李四' }]);
  });

  it('越界：座位不够容纳随行时报 out-of-range', () => {
    const plan = applySeatAssignments(planRosterSeats(roster([guest({ id: 'a', name: '王五', plusOnes: 1 })]), 3), [{ guestId: 'a', seatStart: 3 }]);
    expect(plan.conflicts[0]).toMatchObject({ reason: 'out-of-range', seatStart: 3 });
    expect(plan.rows[0]).toMatchObject({ seatStart: 1, manual: false });
  });

  it('不来的人不能改座', () => {
    const plan = applySeatAssignments(planRosterSeats(roster([guest({ id: 'a', name: '甲', status: 'declined' })]), 2), [{ guestId: 'a', seatStart: 1 }]);
    expect(plan.conflicts[0]).toMatchObject({ reason: 'not-attending', name: '甲' });
  });

  it('名单里没有的人：报 unknown-guest，不凭空造一位', () => {
    const plan = applySeatAssignments(two(), [{ guestId: 'ghost', seatStart: 3 }]);
    expect(plan.conflicts[0]).toMatchObject({ reason: 'unknown-guest', guestId: 'ghost' });
    expect(plan.rows).toHaveLength(2);
  });

  it('同一人连改两次不会占出重叠', () => {
    const plan = applySeatAssignments(two(), [{ guestId: 'a', seatStart: 4 }, { guestId: 'a', seatStart: 3 }]);
    expect(plan.rows[0]).toMatchObject({ seatStart: 3, manual: true });
    expect(plan.conflicts).toEqual([]);
  });
});

describe('applySeatSwap（两人对调）', () => {
  const three = () => planRosterSeats(roster([
    guest({ id: 'a', name: '张三' }), guest({ id: 'b', name: '李四' }), guest({ id: 'c', name: '赵六' }),
  ]), 4);

  it('两人对调：座位互换、两人都记成用户改的，不惊动第三人', () => {
    const plan = applySeatSwap(three(), { guestId: 'a', swapWith: 'b' });
    expect(plan.rows.map(row => row.seatStart)).toEqual([2, 1, 3]);
    expect(plan.rows.map(row => row.manual)).toEqual([true, true, false]);
    expect(plan.refusal).toBeNull();
    expect(plan).toMatchObject({ headsSeated: 3, headsUnseated: 0, seatsIdle: 1 });
  });

  it('对调后越界：报 out-of-range，两人都不动', () => {
    const base = planRosterSeats(roster([
      guest({ id: 'a', name: '王五', plusOnes: 1 }), guest({ id: 'b', name: '李四' }),
    ]), 3);
    const plan = applySeatSwap(base, { guestId: 'a', swapWith: 'b' });
    expect(plan.refusal).toEqual({ guestId: 'a', name: '王五', seatStart: 3, reason: 'out-of-range', occupiedBy: null });
    expect(plan.rows.map(row => row.seatStart)).toEqual([1, 3]);
  });

  it('对调会压到第三人：报 occupied 并点名，不踢人', () => {
    const base = planRosterSeats(roster([
      guest({ id: 'a', name: '张三' }), guest({ id: 'c', name: '赵六' }), guest({ id: 'b', name: '李四', plusOnes: 1 }),
    ]), 4);
    expect(base.rows.map(row => row.seatStart)).toEqual([1, 2, 3]);
    const plan = applySeatSwap(base, { guestId: 'a', swapWith: 'b' });
    expect(plan.refusal).toEqual({ guestId: 'b', name: '李四', seatStart: 1, reason: 'occupied', occupiedBy: '赵六' });
    expect(plan.rows.map(row => row.seatStart)).toEqual([1, 2, 3]);
  });

  it('没排到座的人换不了：报 not-seated', () => {
    const base = planRosterSeats(roster([guest({ id: 'a', name: '张三' }), guest({ id: 'b', name: '李四' })]), 1);
    const plan = applySeatSwap(base, { guestId: 'a', swapWith: 'b' });
    expect(plan.refusal).toEqual({ guestId: 'b', name: '李四', seatStart: 0, reason: 'not-seated', occupiedBy: null });
    expect(plan.rows.map(row => row.seatStart)).toEqual([1, null]);
  });

  it('不来的人不能对调', () => {
    const base = planRosterSeats(roster([guest({ id: 'a', name: '甲', status: 'declined' }), guest({ id: 'b', name: '乙' })]), 2);
    const plan = applySeatSwap(base, { guestId: 'a', swapWith: 'b' });
    expect(plan.refusal).toMatchObject({ reason: 'not-attending', name: '甲' });
  });

  it('自己跟自己换：报 same-guest，不造出两个席', () => {
    const plan = applySeatSwap(three(), { guestId: 'a', swapWith: 'a' });
    expect(plan.refusal).toMatchObject({ reason: 'same-guest', guestId: 'a' });
    expect(plan.rows.map(row => row.seatStart)).toEqual([1, 2, 3]);
  });

  it('重放：单人改座与对调按顺序生效', () => {
    const replay = replaySeatChanges(three(), [{ guestId: 'a', seatStart: 4 }, { guestId: 'a', swapWith: 'b' }]);
    expect(replay.conflicts).toEqual([]);
    expect(replay.refusals).toEqual([]);
    expect(replay.summary.rows.map(row => row.seatStart)).toEqual([2, 4, 3]);
  });
});
