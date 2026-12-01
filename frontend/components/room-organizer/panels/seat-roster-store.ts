import { loadSeatRosterDraft, saveSeatRosterDraft } from '../../../lib/seat-roster-persist';
import { buildRoster, parseRosterNames } from '../../../lib/seat-roster-input';
import { resolveProjectScope } from '../../../lib/project-scope';
import { applySeatMoveCommand, applySeatSwapCommand } from './roster-seat-command';
import type { Roster } from '../../../lib/event-roster';
import type { RosterSeatAssignment, SeatChange } from '../../../lib/roster-seating';

/** 项目内的名单与座次快照。Agent 和入口共用，持久化仍只落本机。 */
export interface SeatRosterSnapshot {
  roster: Roster;
  /** 现场实际摆出的座位数。 */
  seatsSupplied: number;
}

let current: SeatRosterSnapshot | null = null;
let changes: SeatChange[] = [];
let scope: string | null = null;
let rosterText = '';
let saveFailed = false;

/** Agent 和名单入口共用项目切换；即使名单面板未挂载也不能沿用上一项目。 */
export function activateSeatRoster(projectId: string | null | undefined): void {
  const nextScope = resolveProjectScope(projectId);
  if (scope === nextScope) return;
  scope = nextScope;
  current = null;
  changes = [];
  rosterText = '';
  saveFailed = false;
  const draft = loadSeatRosterDraft(scope);
  if (draft) {
    const parsed = parseRosterNames(draft.text);
    if (!parsed.errors.length && parsed.entries.length) {
      current = { roster: draft.roster ?? buildRoster(parsed.entries), seatsSupplied: draft.seats };
      changes = [...(draft.changes ?? [])];
      rosterText = draft.text;
    }
  }
  emit();
}

export function getSeatRosterSaveFailed(): boolean { return saveFailed; }

function persist(): void {
  if (scope === null || !current) return;
  saveFailed = !saveSeatRosterDraft(scope, {
    text: rosterText, seats: current.seatsSupplied, roster: current.roster, changes,
  });
}
/**
 * 派生缓存：`getSeatAssignments` 直接喂给 `useSyncExternalStore`，快照必须是稳定引用。
 * 每次调用都 filter 会返回新数组，React 判定「store 变了」→ 再渲染 → 再 filter，无限循环。
 * 只有 `changes` 被整体换掉（换名单、改座成功）才重算，同一份 `changes` 恒返回同一数组。
 */
let assignmentsSource: readonly SeatChange[] | null = null;
let assignmentsCache: RosterSeatAssignment[] = [];
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

/** 名单到位/换了一份：座位重新自动排，旧的人工改座不作数。 */
export function setSeatRoster(next: SeatRosterSnapshot, source?: { projectId: string | null | undefined; text: string }): void {
  if (source) { scope = resolveProjectScope(source.projectId); rosterText = source.text; }
  current = { roster: next.roster, seatsSupplied: Math.max(0, Math.floor(next.seatsSupplied)) };
  changes = [];
  persist();
  emit();
}

export function clearSeatRoster(projectId?: string): void {
  scope = projectId === undefined ? null : resolveProjectScope(projectId);
  rosterText = '';
  saveFailed = false;
  current = null;
  changes = [];
  emit();
}

export function getSeatRoster(): SeatRosterSnapshot | null {
  return current;
}

/** 单人改座列表（兼容单人改座读点；名单卡使用 getSeatChanges）。引用稳定：同一份 `changes` 只算一次。 */
export function getSeatAssignments(): readonly RosterSeatAssignment[] {
  if (assignmentsSource !== changes) {
    assignmentsSource = changes;
    assignmentsCache = changes.filter((change): change is RosterSeatAssignment => 'seatStart' in change);
  }
  return assignmentsCache;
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
      persist();
      emit();
    }
    return moved.reply;
  }
  const swapped = applySeatSwapCommand({ ...base, assignments: changes });
  if (swapped.status !== 'ignored') {
    if (swapped.status === 'applied') {
      changes = [...swapped.assignments];
      persist();
      emit();
    }
    return swapped.reply;
  }
  return null;
}
