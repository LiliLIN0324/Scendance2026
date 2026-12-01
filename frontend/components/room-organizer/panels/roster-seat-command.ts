import {
  applySeatAssignments, planRosterSeats,
  type RosterSeatAssignment, type RosterSeatInput, type RosterSeatPlan,
} from '../../../lib/roster-seating';
import { recordAgentDecision } from './agent-decision-log';
import type { Roster } from '../../../lib/event-roster';

/**
 * 对话改座：把「把张三换到第 5 席」这句话，落到已有的自动排座结果上。
 *
 * 三层，各自可测：
 * 1. `parseSeatMove` 只认「人 + 第几席」的句子，认不出就返回 null——普通聊天不被吞；
 * 2. `resolveSeatGuest` 把名字对到名单里的人，对不上/对出多个都如实报；
 * 3. `applySeatMoveCommand` 复用 `applySeatAssignments` 执行，**成功的才写决策留痕**。
 *
 * 为什么失败不记留痕：留痕记的是「用户要过 / 不要过」。座位没换成是客观冲突
 * （有人占着、座位不够），不是用户改主意；记成 rejected 会伪造一条用户否决。
 * 失败靠回执那句事实说话——与户外卡 `replaced` 不记同一条口径。
 */

export interface SeatMoveParse {
  guestName: string;
  /** 目标起始席，1 起。 */
  seatStart: number;
}

const CN_DIGITS: Record<string, number> = {
  零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9,
};
const CN_UNITS: Record<string, number> = { 十: 10, 百: 100 };

/** 「五」「十五」「二十三」「一百零五」→ 数字；认不出返回 null。 */
export function chineseSeatNumber(text: string): number | null {
  if (/^\d+$/u.test(text)) {
    const value = Number(text);
    return Number.isSafeInteger(value) && value >= 1 ? value : null;
  }
  let total = 0;
  let current = 0;
  let sawAny = false;
  for (const char of text) {
    if (char in CN_DIGITS) {
      current = CN_DIGITS[char]!;
      sawAny = true;
      continue;
    }
    const unit = CN_UNITS[char];
    if (unit === undefined) return null;
    total += (current === 0 ? 1 : current) * unit;
    current = 0;
    sawAny = true;
  }
  if (!sawAny) return null;
  const value = total + current;
  return value >= 1 ? value : null;
}

const SEAT_UNIT = '(?:席|位|座|个?座位|个座)';
// 名字用惰性量词：先试着把「人」截短，让后面的动词（换/挪/安排/坐）优先吃到。
const NAME = '([^\\s，。,.;；:：!！?？]{1,20}?)';
const NUM = '(\\d+|[零〇一二两三四五六七八九十百]+)';
/** 名字在句末时用贪婪量词，否则惰性只会吃到一个字。 */
const NAME_TAIL = '([^\\s，。,.;；:：!！?？]{1,20})';

/** 人 → 席（把张三换到第 5 席 / 让张三坐第 2 位）。 */
const MOVE_TO_SEAT = new RegExp(`(?:把|将|让|给)?\\s*${NAME}\\s*(?:换|挪|调|移|安排|排|坐)\\s*(?:到)?\\s*第\\s*${NUM}\\s*${SEAT_UNIT}`, 'u');
/** 席 → 人（第 5 席换给张三 / 第 3 位留给李四）。 */
const SEAT_TO_GUEST = new RegExp(`第\\s*${NUM}\\s*${SEAT_UNIT}\\s*(?:换|留给|安排给|并给|给)\\s*${NAME_TAIL}`, 'u');
/** 名字前常见的动词尾巴，去掉再对名单。 */
const NAME_NOISE = /^(?:请|麻烦|帮我|帮忙|把|将|让|给)/u;

/**
 * 解析改座句。认不出（没有「第 N 席」这类落点）就返回 null，交给原来的对话流程。
 */
export function parseSeatMove(message: string): SeatMoveParse | null {
  const text = stripPoliteness(message.replace(/\s+/gu, ' ').trim());
  if (!text) return null;

  const moveToSeat = MOVE_TO_SEAT.exec(text);
  if (moveToSeat) {
    const seatStart = chineseSeatNumber(moveToSeat[2]!);
    const guestName = cleanName(moveToSeat[1]!);
    if (seatStart !== null && guestName) return { guestName, seatStart };
  }
  const seatToGuest = SEAT_TO_GUEST.exec(text);
  if (seatToGuest) {
    const seatStart = chineseSeatNumber(seatToGuest[1]!);
    const guestName = cleanName(seatToGuest[2]!);
    if (seatStart !== null && guestName) return { guestName, seatStart };
  }
  return null;
}

function cleanName(raw: string): string {
  return raw.replace(NAME_NOISE, '').replace(/(?:先生|女士|小姐)$/u, '').trim();
}

/** 「麻烦帮我」「请」这类前缀不参与认人，否则会被当成名字的一部分。 */
function stripPoliteness(text: string): string {
  return text.replace(/^(?:麻烦(?:你|帮我|帮忙)?|请(?:你|帮我|帮忙)?|帮我|帮忙|你)+/u, '').trim();
}

export type SeatGuestLookup =
  | { id: string; name: string }
  | { problem: 'not-in-roster' | 'ambiguous'; candidates: readonly string[] };

/** 名字对名单：先精确，再「包含」；包含出多个就算不确定，不替用户挑。 */
export function resolveSeatGuest(rows: readonly { id: string; name: string }[], guestName: string): SeatGuestLookup {
  const name = guestName.trim();
  if (!name) return { problem: 'not-in-roster', candidates: [] };
  const exact = rows.filter(row => row.name === name);
  if (exact.length === 1) return { id: exact[0]!.id, name: exact[0]!.name };
  if (exact.length > 1) return { problem: 'ambiguous', candidates: exact.map(row => row.name) };
  const loose = rows.filter(row => row.name.includes(name) || name.includes(row.name));
  if (loose.length === 1) return { id: loose[0]!.id, name: loose[0]!.name };
  if (loose.length > 1) return { problem: 'ambiguous', candidates: loose.map(row => row.name) };
  return { problem: 'not-in-roster', candidates: [] };
}

export type SeatMoveStatus = 'ignored' | 'not-in-roster' | 'ambiguous' | 'conflict' | 'applied';

export interface SeatMoveOutcome {
  status: SeatMoveStatus;
  parsed: SeatMoveParse | null;
  /** 成功时追加后的改座列表；其他情况原样返回。 */
  assignments: readonly RosterSeatAssignment[];
  plan: RosterSeatPlan;
  /** 给人看的一句回执；`ignored` 时为 null（这不是改座句）。 */
  reply: string | null;
}

/**
 * 执行一次对话改座。
 *
 * 只有 `applied` 会写决策留痕（`agent-decision-log`），标签形如「座位：张三 第 5 席」，
 * 理由存用户原话——回头能看见「他当时是怎么说的」。
 */
export function applySeatMoveCommand(input: {
  message: string;
  roster: Roster | RosterSeatInput | null;
  seatsSupplied: number;
  assignments?: readonly RosterSeatAssignment[];
}): SeatMoveOutcome {
  const current = input.assignments ?? [];
  const base = planRosterSeats(input.roster, input.seatsSupplied);
  const planFor = (assignments: readonly RosterSeatAssignment[]): RosterSeatPlan =>
    assignments.length > 0 ? applySeatAssignments(base, assignments) : { ...base, conflicts: [] };
  const parsed = parseSeatMove(input.message);

  if (!parsed) {
    return { status: 'ignored', parsed: null, assignments: current, plan: planFor(current), reply: null };
  }

  const lookup = resolveSeatGuest(base.rows, parsed.guestName);
  if ('problem' in lookup) {
    const reply = lookup.problem === 'ambiguous'
      ? `有 ${lookup.candidates.length} 位对得上「${parsed.guestName}」：${lookup.candidates.join('、')}。说全名再改。`
      : `名单里没有「${parsed.guestName}」。`;
    return { status: lookup.problem, parsed, assignments: current, plan: planFor(current), reply };
  }

  const next = [...current, { guestId: lookup.id, seatStart: parsed.seatStart }];
  const plan = planFor(next);
  const conflict = plan.conflicts.at(-1);
  if (conflict) {
    const reply = conflict.reason === 'occupied'
      ? `没换：第 ${conflict.seatStart} 席是${conflict.occupiedBy ?? '别人'}。`
      : conflict.reason === 'out-of-range'
        ? `没换：只有 ${plan.seatsPlanned} 席。`
        : conflict.reason === 'not-attending'
          ? `${lookup.name} 不来，不能改座。`
          : '没换：名单里没有这位。';
    return { status: 'conflict', parsed, assignments: current, plan: planFor(current), reply };
  }

  recordAgentDecision({
    kind: 'approved',
    label: `座位：${lookup.name} 第 ${parsed.seatStart} 席`,
    reason: input.message.trim(),
  });
  return {
    status: 'applied',
    parsed,
    assignments: next,
    plan,
    reply: `${lookup.name} 换到第 ${parsed.seatStart} 席。`,
  };
}
