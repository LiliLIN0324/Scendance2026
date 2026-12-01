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

interface ParseState {
  entries: SeatRosterEntry[];
  errors: string[];
  seen: Set<string>;
}

function newParseState(): ParseState {
  return { entries: [], errors: [], seen: new Set() };
}

/**
 * 校验并收下一位。贴文本与读文件共用这一份规则（长度、重名、条数上限），
 * 免得两条入口各长一套口径。返回 false 表示已达上限，调用方该停。
 */
function acceptEntry(state: ParseState, line: number, nameRaw: string, roleRaw: string): boolean {
  if (state.entries.length >= rosterGuestLimit) {
    state.errors.push(`第 ${line} 行：名单最多 ${rosterGuestLimit} 位。`);
    return false;
  }
  const name = nameRaw.trim();
  const role = roleRaw.trim();
  if (!name) {
    state.errors.push(`第 ${line} 行：没有姓名。`);
    return true;
  }
  if (name.length > 80) {
    state.errors.push(`第 ${line} 行：姓名最多 80 字。`);
    return true;
  }
  if (role.length > 80) {
    state.errors.push(`第 ${line} 行：${name} 的角色最多 80 字。`);
    return true;
  }
  if (state.seen.has(name)) {
    state.errors.push(`第 ${line} 行：${name} 重复，同名嘉宾只能有一位。`);
    return true;
  }
  state.seen.add(name);
  state.entries.push({ name, role });
  return true;
}

/** 逐行解析名单文本。空行忽略；超过条数上限直接报错，不静默截断。 */
export function parseRosterNames(text: string): SeatRosterParseResult {
  const state = newParseState();
  const lines = text.split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const raw = (lines[index] ?? '').trim();
    if (!raw) continue;
    // 有制表符就只按第一个制表符切：这样从 CSV 读回来的角色里的逗号不会被再切一次。
    const tab = raw.indexOf('\t');
    let namePart: string;
    let rolePart: string;
    if (tab >= 0) {
      namePart = raw.slice(0, tab);
      rolePart = raw.slice(tab + 1);
    } else {
      const [head = '', ...rest] = raw.split(SEPARATOR);
      namePart = head;
      rolePart = rest.join(' ');
    }
    if (!acceptEntry(state, index + 1, namePart, rolePart)) break;
  }
  return { entries: state.entries, errors: state.errors };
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

// ==== 文件入口（P4）：CSV / TSV / TXT → 同一份 entries ====

export interface SeatRosterFile {
  /** 只看扩展名挑分隔符；不认识的扩展名按首行内容判断。 */
  name: string;
  text: string;
}

const HEADER_NAMES = new Set(['姓名', '名字', 'name', 'guest', '嘉宾']);
const HEADER_ROLES = new Set(['角色', '身份', 'role', 'title', '备注', '职位']);

function delimiterFor(name: string, text: string): '\t' | ',' | null {
  const dot = name.lastIndexOf('.');
  const ext = dot >= 0 ? name.slice(dot).toLowerCase() : '';
  if (ext === '.tsv' || ext === '.tab') return '\t';
  if (ext === '.csv') return ',';
  const firstLine = text.split(/\r?\n/).find(line => line.trim().length > 0) ?? '';
  if (firstLine.includes('\t')) return '\t';
  if (firstLine.split(',').length > 1) return ',';
  return null;
}

/** 带引号的最小 CSV 切分：`"张三, 主宾"` 算一格，`""` 还原成一个引号。行号指该行起始行。 */
function splitDelimited(text: string, delimiter: string): { line: number; cells: string[] }[] {
  const rows: { line: number; cells: string[] }[] = [];
  let cells: string[] = [];
  let cell = '';
  let quoted = false;
  let line = 1;
  let rowLine = 1;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]!;
    if (quoted) {
      if (char === '"') {
        if (text[index + 1] === '"') { cell += '"'; index += 1; }
        else quoted = false;
      } else {
        if (char === '\n') line += 1;
        cell += char;
      }
      continue;
    }
    if (char === '"' && cell.trim() === '') { quoted = true; cell = ''; continue; }
    if (char === delimiter) { cells.push(cell); cell = ''; continue; }
    if (char === '\r') continue;
    if (char === '\n') {
      cells.push(cell);
      rows.push({ line: rowLine, cells });
      cells = []; cell = '';
      line += 1;
      rowLine = line;
      continue;
    }
    cell += char;
  }
  if (cell.length || cells.length) { cells.push(cell); rows.push({ line: rowLine, cells }); }
  return rows;
}

function isHeaderRow(cells: readonly string[]): boolean {
  const first = (cells[0] ?? '').trim().toLowerCase();
  const second = (cells[1] ?? '').trim().toLowerCase();
  return HEADER_NAMES.has(first) && (second === '' || HEADER_ROLES.has(second));
}

/**
 * 名单文件 → entries。
 *
 * 口径：`.csv` 按逗号、`.tsv`/`.tab` 按制表符；其他扩展名先看首行有没有分隔符，
 * 没有就按「每行一人」的自由文本走。首行是「姓名,角色」这类表头时跳过。
 * 空文件要报错，不能回一份空名单让入口误以为读成功。
 */
export function parseRosterFile(file: SeatRosterFile): SeatRosterParseResult {
  const text = file.text.replace(/^\uFEFF/, '');
  const delimiter = delimiterFor(file.name, text);
  if (!delimiter) return parseRosterNames(text);
  const state = newParseState();
  const rows = splitDelimited(text, delimiter);
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index]!;
    const cells = row.cells.map(cell => cell.trim());
    if (cells.every(cell => cell === '')) continue;
    if (index === 0 && isHeaderRow(cells)) continue;
    const [first = '', ...rest] = cells;
    if (!acceptEntry(state, row.line, first, rest.join(' '))) break;
  }
  if (!state.entries.length && !state.errors.length) {
    state.errors.push('文件里没有名单：第一列写姓名。');
  }
  return { entries: state.entries, errors: state.errors };
}

/** 读回来的名单回填到输入框时用：制表符分隔，角色里的逗号能原样保留。 */
export function rosterEntriesToText(entries: readonly SeatRosterEntry[]): string {
  return entries.map(entry => (entry.role ? `${entry.name}\t${entry.role}` : entry.name)).join('\n');
}

