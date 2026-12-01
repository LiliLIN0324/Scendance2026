import { rosterSchema, type Roster } from './event-roster';

/** 与 `rosterSchema` 的 `guests` 上限同值；契约变了这里跟着改，用例会钉住。 */
export const rosterGuestLimit = 2000;

/**
 * P4：名单文本 → `Roster`（纯函数层，不读写浏览器存储）。
 *
 * 为什么单独一层：名单入口要能离线测——贴过来的文本怎么切行、哪一行算错，
 * 不能靠渲染组件去猜。这里只做两件事：把「每行一人」的文本切成姓名/角色，
 * 再交给 `rosterSchema` 校验（同名、长度、条数上限都归契约，不另立一套）。
 *
 * 分隔口径：制表符、中英文逗号、竖线、或两个以上空格视为姓名与角色的分隔；
 * 单个空格不切（"Mary Jane" 是一个人）。姓名必填，角色可空。
 */

export interface SeatRosterEntry {
  name: string;
  role: string;
}

export interface SeatRosterParseResult {
  entries: SeatRosterEntry[];
  /** 每条对应一行，指明行号与原因；有错时调用方不应落座。 */
  errors: string[];
}

const SEPARATOR = /\t|,|，|\||\s{2,}/;

/** 逐行解析名单文本。空行忽略；超过条数上限直接报错，不静默截断。 */
export function parseRosterNames(text: string): SeatRosterParseResult {
  const entries: SeatRosterEntry[] = [];
  const errors: string[] = [];
  const seen = new Set<string>();
  const lines = text.split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const raw = (lines[index] ?? '').trim();
    if (!raw) continue;
    const line = index + 1;
    if (entries.length >= rosterGuestLimit) {
      errors.push(`第 ${line} 行：名单最多 ${rosterGuestLimit} 位。`);
      break;
    }
    const [namePart = '', ...rest] = raw.split(SEPARATOR);
    const name = namePart.trim();
    const role = rest.join(' ').trim();
    if (!name) {
      errors.push(`第 ${line} 行：没有姓名。`);
      continue;
    }
    if (name.length > 80) {
      errors.push(`第 ${line} 行：姓名最多 80 字。`);
      continue;
    }
    if (role.length > 80) {
      errors.push(`第 ${line} 行：${name} 的角色最多 80 字。`);
      continue;
    }
    if (seen.has(name)) {
      errors.push(`第 ${line} 行：${name} 重复，同名嘉宾只能有一位。`);
      continue;
    }
    seen.add(name);
    entries.push({ name, role });
  }
  return { entries, errors };
}

/** 生成稳定的 uuid：优先用浏览器实现，测试环境缺 crypto 时按 v4 形状补一个。 */
function guestId(): string {
  const cryptoApi = globalThis.crypto;
  if (typeof cryptoApi?.randomUUID === 'function') return cryptoApi.randomUUID();
  const hex = '0123456789abcdef';
  const bytes = new Uint8Array(16);
  if (typeof cryptoApi?.getRandomValues === 'function') cryptoApi.getRandomValues(bytes);
  else for (let index = 0; index < bytes.length; index += 1) bytes[index] = Math.floor(Math.random() * 256);
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const digits = Array.from(bytes, byte => hex[byte >> 4]! + hex[byte & 0x0f]!).join('');
  return `${digits.slice(0, 8)}-${digits.slice(8, 12)}-${digits.slice(12, 16)}-${digits.slice(16, 20)}-${digits.slice(20)}`;
}

/**
 * 把解析结果落成 `Roster`。校验走契约 `rosterSchema`——
 * 这样入口和上传、对话改座读的是同一份结构。
 */
export function buildRoster(entries: readonly SeatRosterEntry[]): Roster {
  return rosterSchema.parse({
    guests: entries.map(entry => ({ id: guestId(), name: entry.name, role: entry.role })),
  });
}

/** 空名单判定：没有姓名的名单与「名单还没到」等价。 */
export function rosterIsEmpty(roster: Roster | null | undefined): boolean {
  return !roster || roster.guests.length === 0;
}

