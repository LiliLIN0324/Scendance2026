import type { Roster, RosterGuest } from './event-roster';

/**
 * P4：名册 → 座次与人数（纯函数层）。
 *
 * 输入取**真实名单模型** `Roster`（`lib/event-roster.ts`，上传名单走同一份 zod 结构），
 * 不另起一套。为了让调用方与测试都能只给必要字段，这里按结构取子集，
 * 不做 zod parse——校验归 `rosterSchema`，这里只算。
 *
 * 验收口径（升级计划 P4）：每位出席者有安排，或有一条明确的「为什么没安排」；
 * 人数与物料一致。所以**不存在沉默的未安排**：`seated=false` 必有 `reason`。
 *
 * 座位按名册顺序自动排（用户口径：名单上传后自动排座），并且**一个客人连同随行
 * 人数整体占位**：剩余座位不够这一组就整组 `no-seat`，不做半组入座——半组入座
 * 会让人数与物料对不上。
 */

/** 会到场、需要座位的状态。`waitlisted` 待定不占座，`declined`/`noShow` 不来。 */
const ATTENDING: ReadonlySet<RosterGuest['status']> = new Set(['invited', 'registered', 'attended']);

export type RosterSeatReason = 'declined' | 'opted-out' | 'no-show' | 'waitlisted' | 'no-seat';

/** 计算座位只需要这些字段；`Roster` 天然满足。 */
export type RosterSeatGuest = Pick<
  RosterGuest, 'id' | 'name' | 'status' | 'optedOut' | 'plusOnes' | 'dietary' | 'accessibility' | 'role'
>;
export type RosterSeatInput = { guests: readonly RosterSeatGuest[] };

export interface RosterSeatRow {
  id: string;
  name: string;
  role: string;
  /** 本组占位人数（本人 + 随行）；不来时为 0。 */
  heads: number;
  /** 排到的第一个座位序号（1 起）；未入座为 null。 */
  seatStart: number | null;
  seated: boolean;
  /** 这席是对话里改来的（用户指定），不是自动排的。 */
  manual: boolean;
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
  /** 缺席与未定的人按原因归组，交场时直接念得出理由。 */
  notAttending: Readonly<Record<Exclude<RosterSeatReason, 'no-seat'>, readonly string[]>>;
}

export function planRosterSeats(roster: RosterSeatInput | Roster | null | undefined, seatsPlanned: number): RosterSeatSummary {
  const guests = roster?.guests ?? [];
  const seats = Math.max(0, Math.floor(seatsPlanned));
  let left = seats;
  let seatCursor = 0;
  const rows: RosterSeatRow[] = [];
  const notAttending: Record<Exclude<RosterSeatReason, 'no-seat'>, string[]> = {
    declined: [], 'opted-out': [], 'no-show': [], waitlisted: [],
  };

  for (const guest of guests) {
    const blocked = notAttendingReason(guest);
    const keep = {
      id: guest.id, name: guest.name, role: guest.role ?? '',
      dietary: guest.dietary ?? '', accessibility: guest.accessibility ?? '',
    };
    if (blocked) {
      notAttending[blocked].push(guest.name);
      rows.push({ ...keep, heads: 0, seatStart: null, seated: false, manual: false, reason: blocked });
      continue;
    }
    const heads = 1 + Math.max(0, guest.plusOnes ?? 0);
    if (heads > left) {
      rows.push({ ...keep, heads, seatStart: null, seated: false, manual: false, reason: 'no-seat' });
      continue;
    }
    left -= heads;
    seatCursor += 1;
    rows.push({ ...keep, heads, seatStart: seatCursor, seated: true, manual: false, reason: null });
    seatCursor += heads - 1;
  }

  const sum = (pick: (row: RosterSeatRow) => number) => rows.reduce((total, row) => total + pick(row), 0);
  return {
    rows,
    headsExpected: sum(row => row.heads),
    headsSeated: sum(row => (row.seated ? row.heads : 0)),
    headsUnseated: sum(row => (row.seated || !row.heads ? 0 : row.heads)),
    seatsPlanned: seats,
    seatsIdle: left,
    notAttending,
  };
}

/** 明确的不出席原因；返回 null 表示「该来」。 */
function notAttendingReason(guest: RosterSeatGuest): Exclude<RosterSeatReason, 'no-seat'> | null {
  // 退出是独立旗标：status 可能仍停在 invited，所以先判它。
  if (guest.optedOut) return 'opted-out';
  if (guest.status === 'declined') return 'declined';
  if (guest.status === 'noShow') return 'no-show';
  if (guest.status === 'waitlisted') return 'waitlisted';
  return ATTENDING.has(guest.status) ? null : 'waitlisted';
}

/** 人数与物料（座位供给）对账结果。 */
export interface RosterSeatSupply {
  /** 现场真实摆放的座位数。 */
  seatsSupplied: number;
  /** 按状态应到场的人数（含随行）。 */
  headsExpected: number;
  /** 供给减应到：负数=缺座，正数=多出的座。 */
  gap: number;
  verdict: 'matched' | 'short' | 'idle';
  /** 缺座时要补的席数；不缺为 0。 */
  seatsToAdd: number;
}

/**
 * P4：人数与物料对账（验收口径「人数与物料一致」的纯函数侧）。
 *
 * 只回答「座够不够」，不提议怎么改物料；缺口以人头为单位，含随行。
 */
export function checkSeatSupply(summary: RosterSeatSummary, seatsSupplied: number): RosterSeatSupply {
  const supplied = Number.isFinite(seatsSupplied) ? Math.max(0, Math.floor(seatsSupplied)) : 0;
  const heads = summary.headsExpected;
  const gap = supplied - heads;
  return {
    seatsSupplied: supplied,
    headsExpected: heads,
    gap,
    verdict: gap < 0 ? 'short' : gap > 0 ? 'idle' : 'matched',
    seatsToAdd: gap < 0 ? -gap : 0,
  };
}

/** 对话里改座：把某位客人挪到指定起始席（1 起，含随行整体）。 */
export interface RosterSeatAssignment {
  guestId: string;
  seatStart: number;
}

export type RosterSeatConflictReason = 'unknown-guest' | 'not-attending' | 'out-of-range' | 'occupied';

/** 改座没成功的确切原因；不静默失败。 */
export interface RosterSeatConflict {
  guestId: string;
  name: string;
  seatStart: number;
  reason: RosterSeatConflictReason;
  /** `occupied` 时占着那席的人；其他为 null。 */
  occupiedBy: string | null;
}

export interface RosterSeatPlan extends RosterSeatSummary {
  conflicts: readonly RosterSeatConflict[];
}

/**
 * 在自动排座结果上应用用户（对话里）指定的座位。
 *
 * 规则（用户口径：自动排为主，对话里能改某人的座位）：
 * - 改座只挪被点名的人，不自动给别人让位；目标席被占就报冲突，不踢人。
 * - 改到的新席位不够容纳随行时算越界，不做半组入座。
 * - 不来的人（已拒绝/已退出/未到场/候补）不能改座，报原因。
 * - 名单里没有的人报 `unknown-guest`，不凭空造一位。
 * 冲突只增不减：一条没成功就原席不动，避免两张椅子里坐出三个人。
 */
export function applySeatAssignments(
  summary: RosterSeatSummary,
  assignments: readonly RosterSeatAssignment[],
): RosterSeatPlan {
  const rows = summary.rows.map(row => ({ ...row }));
  const conflicts: RosterSeatConflict[] = [];
  const owners = new Map<number, string>();
  const occupy = (row: RosterSeatRow) => {
    if (row.seatStart === null) return;
    for (let seat = row.seatStart; seat < row.seatStart + row.heads; seat += 1) owners.set(seat, row.id);
  };
  rows.forEach(occupy);

  for (const assignment of assignments) {
    const row = rows.find(item => item.id === assignment.guestId);
    const start = Math.floor(Number(assignment.seatStart));
    if (!row) {
      conflicts.push({ guestId: assignment.guestId, name: '', seatStart: start, reason: 'unknown-guest', occupiedBy: null });
      continue;
    }
    if (row.heads === 0) {
      conflicts.push({ guestId: row.id, name: row.name, seatStart: start, reason: 'not-attending', occupiedBy: null });
      continue;
    }
    if (!Number.isFinite(start) || start < 1 || start + row.heads - 1 > summary.seatsPlanned) {
      conflicts.push({ guestId: row.id, name: row.name, seatStart: start, reason: 'out-of-range', occupiedBy: null });
      continue;
    }
    let blocker: RosterSeatRow | undefined;
    for (let seat = start; seat < start + row.heads; seat += 1) {
      const ownerId = owners.get(seat);
      if (ownerId && ownerId !== row.id) {
        blocker = rows.find(item => item.id === ownerId);
        break;
      }
    }
    if (blocker) {
      conflicts.push({ guestId: row.id, name: row.name, seatStart: start, reason: 'occupied', occupiedBy: blocker.name });
      continue;
    }
    // 先腾旧席，再占新席：同一人连续改两次也不会占出重叠。
    if (row.seatStart !== null) {
      for (let seat = row.seatStart; seat < row.seatStart + row.heads; seat += 1) {
        if (owners.get(seat) === row.id) owners.delete(seat);
      }
    }
    row.seatStart = start;
    row.seated = true;
    row.reason = null;
    row.manual = true;
    occupy(row);
  }

  const headsSeated = rows.reduce((total, row) => total + (row.seated ? row.heads : 0), 0);
  return {
    ...summary,
    rows,
    headsSeated,
    headsUnseated: rows.reduce((total, row) => total + (row.seated || row.heads === 0 ? 0 : row.heads), 0),
    seatsIdle: Math.max(0, summary.seatsPlanned - headsSeated),
    conflicts,
  };
}
