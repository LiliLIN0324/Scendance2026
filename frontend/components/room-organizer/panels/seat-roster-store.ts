import { applySeatMoveCommand, applySeatSwapCommand } from './roster-seat-command';
import type { Roster } from '../../../lib/event-roster';
import type { RosterSeatAssignment, SeatChange } from '../../../lib/roster-seating';

/**
 * 名单来源（当前在场的那份名单 + 现场座位数）。
 *
 * 为什么要有这一层：`AgentPanel` 的挂载点在独占文件里，不能给它加 prop；而名单
 * 上传入口还没做，面板本身也拿不到 `Roster`（现有 `BriefMemory` 只有人数，没有
 * 姓名）。所以把「当前名单」放成一个模块级快照，由将来的名单入口调用
 * `setSeatRoster`，面板在发送口读取——与 `agent-chat-store` 同一套做法，
 * 不新增 context，也不碰独占文件。
 *
 * 没有名单时 `takeSeatMoveReply` 恒返回 null：改座句原样交给模型，行为不变。
 */
export interface SeatRosterSnapshot {
  roster: Roster;
  /** 现场实际摆出的座位数。 */
  seatsSupplied: number;
}

let current: SeatRosterSnapshot | null = null;
let changes: SeatChange[] = [];
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

/** 名单到位/换了一份：座位重新自动排，旧的人工改座不作数。 */
export function setSeatRoster(next: SeatRosterSnapshot): void {
  current = { roster: next.roster, seatsSupplied: Math.max(0, Math.floor(next.seatsSupplied)) };
  changes = [];
  emit();
}

export function clearSeatRoster(): void {
  current = null;
  changes = [];
  emit();
}

export function getSeatRoster(): SeatRosterSnapshot | null {
  return current;
}

/** 单人改座列表（名单卡目前只认这一种）。 */
export function getSeatAssignments(): readonly RosterSeatAssignment[] {
  return changes.filter((change): change is RosterSeatAssignment => 'seatStart' in change);
}

/** 全部座位改动词（含两人对调），按发生顺序——对调不能拆成两条单人改座重放。 */
export function getSeatChanges(): readonly SeatChange[] {
  return changes;
}

export function subscribeSeatRoster(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * 发送口用：这句话若是改座（单人改座或两人对调），就返回给用户看的回执并吞掉这次模型调用；
 * 不是改座（或当前没有名单）就返回 null，交给原来的流程。
 *
 * 先判单人改座再判对调：「第 N 席」这类有明确落点的句子只可能走前一条。
 * 只有真正换成时才推进改动词列表；没换成也回一句话——用户得知道为什么没动。
 */
export function takeSeatMoveReply(text: string): string | null {
  if (!current) return null;
  const base = { message: text, roster: current.roster, seatsSupplied: current.seatsSupplied };
  const moved = applySeatMoveCommand({ ...base, assignments: changes });
  if (moved.status !== 'ignored') {
    if (moved.status === 'applied') {
      changes = [...moved.assignments];
      emit();
    }
    return moved.reply;
  }
  const swapped = applySeatSwapCommand({ ...base, assignments: changes });
  if (swapped.status !== 'ignored') {
    if (swapped.status === 'applied') {
      changes = [...swapped.assignments];
      emit();
    }
    return swapped.reply;
  }
  return null;
}
