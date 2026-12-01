import { describe, expect, it } from 'vitest';
import { planRosterSeats } from './roster-seating';
import type { BriefGuest, BriefRoster } from './event-brief';

/**
 * P4 第一片护栏：每位出席者要么有位、要么有明确原因；人数与座位对得上。
 * 按位置断言（state / reason / 计数），不按某个固定话术断言。
 */
function guest(over: Partial<BriefGuest> & { id: string }): BriefGuest {
  return {
    name: over.id,
    status: 'invited',
    optedOut: false,
    plusOnes: null,
    needsTravel: null,
    dietary: '',
    accessibility: '',
    ...over,
  };
}
const roster = (...guests: BriefGuest[]): BriefRoster => ({ guests });

describe('planRosterSeats', () => {
  it('座位够：人人有位，空座如实计数', () => {
    const out = planRosterSeats(roster(guest({ id: 'g1' }), guest({ id: 'g2' })), 3);
    expect(out.rows.map(row => row.seated)).toEqual([true, true]);
    expect(out.rows.every(row => row.reason === null)).toBe(true);
    expect(out.headsExpected).toBe(2);
    expect(out.headsSeated).toBe(2);
    expect(out.headsUnseated).toBe(0);
    expect(out.seatsIdle).toBe(1);
  });

  it('座位不够：没位的人带 no-seat，不沉默', () => {
    const out = planRosterSeats(roster(guest({ id: 'g1' }), guest({ id: 'g2' })), 1);
    expect(out.rows[0]).toMatchObject({ seated: true, reason: null, heads: 1 });
    expect(out.rows[1]).toMatchObject({ seated: false, reason: 'no-seat', heads: 1 });
    expect(out.headsUnseated).toBe(1);
    expect(out.seatsIdle).toBe(0);
  });

  it('随行人数整体占位：一组座不够就整组不安排，不做半组入座', () => {
    const out = planRosterSeats(roster(guest({ id: 'family', plusOnes: 2 }), guest({ id: 'solo' })), 2);
    expect(out.rows[0]).toMatchObject({ seated: false, reason: 'no-seat', heads: 3 });
    // 前一组没坐下，座位留给下一组，人数才能和物料对上
    expect(out.rows[1]).toMatchObject({ seated: true, reason: null, heads: 1 });
    expect(out.headsSeated).toBe(1);
    expect(out.headsUnseated).toBe(3);
    expect(out.seatsIdle).toBe(1);
  });

  it('不来的人各有原因、不占座、不计数', () => {
    const out = planRosterSeats(roster(
      guest({ id: 'declined', status: 'declined' }),
      guest({ id: 'out', optedOut: true, status: 'invited' }),
      guest({ id: 'absent', status: 'no_show' }),
      guest({ id: 'wait', status: 'waitlisted' }),
      guest({ id: 'here', status: 'attended' }),
    ), 5);
    expect(out.rows.map(row => row.reason)).toEqual(['declined', 'opted-out', 'no-show', 'waitlisted', null]);
    expect(out.rows.filter(row => row.heads === 0)).toHaveLength(4);
    expect(out.headsExpected).toBe(1);
    expect(out.headsSeated).toBe(1);
    expect(out.seatsIdle).toBe(4);
  });

  it('退出旗标优先于状态：status 还是 invited 也不排座', () => {
    const out = planRosterSeats(roster(guest({ id: 'g1', optedOut: true, status: 'registered' })), 3);
    expect(out.rows[0]).toMatchObject({ seated: false, reason: 'opted-out', heads: 0 });
    expect(out.seatsIdle).toBe(3);
  });

  it('随行人数计入人头，null 按本人一人算', () => {
    const out = planRosterSeats(roster(guest({ id: 'a', plusOnes: 1 }), guest({ id: 'b' })), 10);
    expect(out.headsExpected).toBe(3);
    expect(out.rows.map(row => row.heads)).toEqual([2, 1]);
  });

  it('空名册与没有名册都给空结果，不抛错', () => {
    expect(planRosterSeats(roster(), 4)).toMatchObject({ rows: [], headsExpected: 0, seatsIdle: 4 });
    expect(planRosterSeats(null, 4)).toMatchObject({ rows: [], headsExpected: 0, seatsIdle: 4 });
    expect(planRosterSeats(undefined, -2).seatsPlanned).toBe(0);
  });

  it('饮食与无障碍随人带出，交场时不用再回读名册', () => {
    const out = planRosterSeats(roster(guest({ id: 'g1', dietary: '素食', accessibility: '轮椅通道' })), 1);
    expect(out.rows[0]).toMatchObject({ dietary: '素食', accessibility: '轮椅通道' });
  });
});
