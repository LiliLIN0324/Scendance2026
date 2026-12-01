/**
 * P4：名单入口的本地草稿（只落本机，不上云）。
 *
 * 为什么需要它：`seat-roster-store` 是内存快照，刷新就空；名单一旦丢了，
 * 对话改座立刻退回「不进模型」之前的老路。名单本身（姓名、角色、座位数）
 * 是用户自己填的、只在本人设备可见的草稿，按项目 scope 分开存，不跨项目串用。
 *
 * 口径：读写都不抛——隐私模式 / 配额满 / 半截 JSON 一律回落 null 或静默失败，
 * 由调用方按「没有草稿」处理；不把存储异常说成名单已保存。
 */

import { rosterSchema, type Roster } from './event-roster';
import { planRosterSeats, replaySeatChanges, type SeatChange } from './roster-seating';
import { resolveProjectScope } from './project-scope';

export interface SeatRosterDraft {
  /** 用户原样贴进来的名单文本，回来还是同一份，不替他重排。 */
  text: string;
  /** 现场实际摆出的座位数。 */
  seats: number;
  roster?: Roster;
  changes?: readonly SeatChange[];
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

const KEY_PREFIX = 'scendance:seat-roster-v1:';
const MAX_TEXT = 200_000;
const MAX_SEATS = 100_000;

export function seatRosterKey(projectId: string | null | undefined): string {
  return `${KEY_PREFIX}${resolveProjectScope(projectId)}`;
}

function store(): StorageLike | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function loadSeatRosterDraft(projectId: string | null | undefined, storage?: StorageLike | null): SeatRosterDraft | null {
  const target = storage ?? store();
  if (!target) return null;
  try {
    const raw = target.getItem(seatRosterKey(projectId));
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const record = parsed as Partial<SeatRosterDraft>;
    if (typeof record.text !== 'string' || record.text.length > MAX_TEXT) return null;
    const seats = Number(record.seats);
    if (!Number.isInteger(seats) || seats < 0 || seats > MAX_SEATS) return null;
    if (record.roster === undefined && record.changes === undefined) return { text: record.text, seats };
    const roster = rosterSchema.safeParse(record.roster);
    if (!roster.success || !Array.isArray(record.changes)) return null;
    const ids = new Set(roster.data.guests.map(guest => guest.id));
    const changes: SeatChange[] = [];
    for (const change of record.changes) {
      if (!change || typeof change !== 'object' || !ids.has(change.guestId)) return null;
      if ('swapWith' in change) {
        if (!ids.has(change.swapWith)) return null;
        changes.push({ guestId: change.guestId, swapWith: change.swapWith });
      } else {
        if (!Number.isInteger(change.seatStart) || change.seatStart < 1 || change.seatStart > seats) return null;
        changes.push({ guestId: change.guestId, seatStart: change.seatStart });
      }
    }
    const replay = replaySeatChanges(planRosterSeats(roster.data, seats), changes);
    if (replay.conflicts.length || replay.refusals.length) return null;
    return { text: record.text, seats, roster: roster.data, changes };
  } catch {
    return null;
  }
}

export function saveSeatRosterDraft(projectId: string | null | undefined, draft: SeatRosterDraft, storage?: StorageLike | null): boolean {
  const target = storage ?? store();
  if (!target) return false;
  const { text, seats } = draft;
  if (text.length > MAX_TEXT || !Number.isInteger(seats) || seats < 0 || seats > MAX_SEATS) return false;
  try {
    target.setItem(seatRosterKey(projectId), JSON.stringify({ text, seats, ...(draft.roster ? { roster: draft.roster, changes: draft.changes ?? [] } : {}) }));
    return true;
  } catch {
    return false;
  }
}

export function dropSeatRosterDraft(projectId: string | null | undefined, storage?: StorageLike | null): void {
  const target = storage ?? store();
  if (!target) return;
  try {
    target.removeItem(seatRosterKey(projectId));
  } catch {
    // 删不掉就留着：下次读到的是一份旧名单，比把它当成新名单安全。
  }
}
