import type { BriefGuest, BriefRoster } from './event-brief';

/**
 * P4 第一片：名册 → 座次与人数（纯函数层，不接线到界面）。
 *
 * 验收口径（升级计划 P4）：每位出席者有安排，或有一条明确的「为什么没安排」；
 * 人数与物料一致。所以这里**不返回「沉默的未安排」**——每一行都带 state + reason，
 * 领导能据此判断是「人家不来」还是「座位不够」。
 *
 * 座位分配按名册顺序贪心，且**一个客人连同随行人数整体占位**：剩余座位不够他这一组
 * 人就整组不安排（no-seat），不做半组入座——半组入座会让人数与物料对不上。
 */

/** 会到场、需要座位的状态。`waitlisted` 待定不算占座，`declined`/`no_show` 不来。 */
const ATTENDING: ReadonlySet<BriefGuest['status']> = new Set(['invited', 'registered', 'attended']);

export type RosterSeatReason = 'declined' | 'opted-out' | 'no-show' | 'waitlisted' | 'no-seat';

export interface RosterSeatRow {
  id: string;
  name: string;
  /** 本组占位人数（本人 + 随行）；不来时为 0。 */
  heads: number;
  seated: boolean;
  /** 没入座的原因；`seated` 为 true 时是 null。永远不为「未说明」。 */
  reason: RosterSeatReason | null;
  dietary: string;
  accessibility: string;
}

export interface RosterSeatSummary {
  rows: readonly RosterSeatRow[];
  /** 按状态应到场的人数（含随行）。 */
  headsExpected: number;
  /** 已经安排到座位的人数（含随行）。 */
  headsSeated: number;
  /** 该来却没座位的人数（含随行）。 */
  headsUnseated: number;
  seatsPlanned: number;
  /** 安排完还空着的座位数；不会为负（不够的走 headsUnseated）。 */
  seatsIdle: number;
}

export function planRosterSeats(roster: BriefRoster | null | undefined, seatsPlanned: number): RosterSeatSummary {
  const guests = roster?.guests ?? [];
  const seats = Math.max(0, Math.floor(seatsPlanned));
  let left = seats;
  const rows: RosterSeatRow[] = [];

  for (const guest of guests) {
    const blocked = notAttendingReason(guest);
    const heads = blocked ? 0 : 1 + Math.max(0, guest.plusOnes ?? 0);
    const keep = { id: guest.id, name: guest.name, dietary: guest.dietary, accessibility: guest.accessibility };
    if (blocked) {
      rows.push({ ...keep, heads: 0, seated: false, reason: blocked });
      continue;
    }
    if (heads > left) {
      rows.push({ ...keep, heads, seated: false, reason: 'no-seat' });
      continue;
    }
    left -= heads;
    rows.push({ ...keep, heads, seated: true, reason: null });
  }

  const sum = (pick: (row: RosterSeatRow) => number) => rows.reduce((total, row) => total + pick(row), 0);
  return {
    rows,
    headsExpected: sum(row => row.heads),
    headsSeated: sum(row => (row.seated ? row.heads : 0)),
    headsUnseated: sum(row => (row.seated || !row.heads ? 0 : row.heads)),
    seatsPlanned: seats,
    seatsIdle: left,
  };
}

/** 明确的不出席原因；返回 null 表示「该来」。 */
function notAttendingReason(guest: BriefGuest): RosterSeatReason | null {
  // 退出是独立旗标：status 可能仍停在 invited，所以先判它。
  if (guest.optedOut) return 'opted-out';
  if (guest.status === 'declined') return 'declined';
  if (guest.status === 'no_show') return 'no-show';
  if (guest.status === 'waitlisted') return 'waitlisted';
  return ATTENDING.has(guest.status) ? null : 'waitlisted';
}
