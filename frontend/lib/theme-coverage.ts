/**
 * 夜间适配门禁的核心：解析 CSS，找出「以字面色写死、且不会被 body.is-theme-dark 覆盖」的声明。
 *
 * 为什么需要它：`docs/05-设计规范.md` §四 早就写了「组件 CSS 禁止十六进制字面量」「暗色只在
 * 暗色块重映射 L1」，但从来没有机器执行过，于是 16 轮补丁把暗色覆盖堆成 438 条散落规则，
 * 新增面板的夜间态只能靠人眼发现。本模块把「哪些字面色还没适配」变成可执行判定。
 *
 * 判定口径（宁可漏报，不可误报——门禁误报会让人直接关掉它）：
 *   1. 只认**字面色声明**：属性是 background/background-color/color/border*-color/fill/stroke，
 *      且值里含 hex / rgb() / hsl() / 具名色。`var(--tok, #fallback)` 的兜底值不算（有 token 就自动适配）。
 *      阴影、渐变、半透明黑白纱（α<0.85）不算——它们是刻意的装饰层。
 *   2. 只认**会坏的两类**：背景写死浅色（深色下出现白块）；文字写死深色（深色下读不出来）。
 *      白字压彩底（如绿底白字按钮）是有意为之，不报。
 *   3. 「已被覆盖」= 全库存在 `body.is-theme-dark <X>`，其 <X> 去掉前缀后与浅色选择器相等或互为前缀
 *      （覆盖 `:hover` / 后代这类变体）。浅色岛、画布浮层、作用域外走显式台账。
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export interface LiteralHit {
  file: string;
  line: number;
  selector: string;
  prop: string;
  value: string;
  literal: string;
  kind: '浅面板' | '深文字';
  suggested: string | null;
}

export interface Rule {
  file: string;
  line: number;
  selector: string;
  body: string;
}

const SURFACE_PROPS = new Set([
  'background', 'background-color', 'border', 'border-color',
  'border-top', 'border-right', 'border-bottom', 'border-left',
  'border-top-color', 'border-right-color', 'border-bottom-color', 'border-left-color',
]);
const TEXT_PROPS = new Set(['color', 'fill', 'stroke']);

const LITERAL_RE = /#[0-9a-fA-F]{3,8}\b|\brgba?\([^)]*\)|\bhsla?\([^)]*\)|\b(?:white|black|silver|gainsboro|whitesmoke)\b/;

/** L1 浅色真值 → token 名，用于给出「换成哪个 token」的机械化建议。 */
export const L1_SUGGEST: Record<string, string> = {
  '#ffffff': 'paper', '#fff': 'paper',
  '#ecedef': 'plane-deep', '#efeff1': 'hair-soft', '#e4e4e7': 'hair',
  '#a6aab2': 'faint', '#55585f': 'ink-soft', '#141416': 'ink',
  '#71767e': 'wk-muted', '#4a7c59': 'green', '#35624a': 'green-deep',
  '#eef3ef': 'green-pale', '#b4443c': 'err', '#96651f': 'warn',
};

export function luminance(hex: string): number | null {
  let h = hex.replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  if (h.length === 8) h = h.slice(0, 6);
  if (h.length !== 6 || /[^0-9a-fA-F]/.test(h)) return null;
  const n = Number.parseInt(h, 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** 暗色下的面板纸面（--plane 在 body.is-theme-dark 的值）。 */
export const DARK_PLANE = '#25282f';

/** 判定阈值：与暗色纸面对比度低于此值的文字读不出来，高于此值的底色是一块亮斑。 */
export const CONTRAST_THRESHOLD = 3.2;

/** HSL 饱和度（0–1）。用来区分「近中性的浅色」与「饱和的品牌色」：后者在暗底上是有意为之。 */
export function saturation(hex: string): number | null {
  let h = hex.replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  if (h.length !== 6 || /[^0-9a-fA-F]/.test(h)) return null;
  const n = Number.parseInt(h, 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  return max === 0 ? 0 : (max - min) / max;
}

/** 近中性上限：超过这个饱和度即视为品牌/语义色，暗色下不算「没适配」。 */
export const NEUTRAL_SATURATION = 0.35;

/** WCAG 相对对比度。用「与暗色纸面的对比度」判断是否适配，比亮度阈值准：饱和的品牌蓝/红在暗底其实很清楚。 */
export function contrastRatio(hexA: string, hexB: string): number | null {
  const a = luminance(hexA);
  const b = luminance(hexB);
  if (a === null || b === null) return null;
  const [hi, lo] = a > b ? [a, b] : [b, a];
  return (hi + 0.05) / (lo + 0.05);
}

/** 去掉注释：块注释整体删除，行号用等长空白占位以保持不变。 */
function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));
}

/** 花括号配对提取所有规则；@media/@supports/@layer 只下钻一层容器，容器本身不产生规则。 */
export function parseRules(file: string, raw: string): Rule[] {
  const css = stripComments(raw);
  const rules: Rule[] = [];
  const lineAt = (idx: number): number => css.slice(0, idx).split('\n').length;

  const walk = (from: number, to: number): void => {
    let i = from;
    while (i < to) {
      const open = css.indexOf('{', i);
      if (open < 0 || open >= to) return;
      const selector = css.slice(i, open).trim();
      const selectorStart = i + (css.slice(i, open).length - css.slice(i, open).trimStart().length);
      // 花括号配对找块尾
      let depth = 1;
      let j = open + 1;
      while (depth > 0 && j < to) {
        if (css[j] === '{') depth += 1;
        else if (css[j] === '}') depth -= 1;
        j += 1;
      }
      const body = css.slice(open + 1, j - 1);
      if (selector.startsWith('@')) {
        // 容器指令：下钻；@font-face / @keyframes 内部不是选择器，不下钻也不产出规则
        if (/^@(media|supports|layer|container)/.test(selector)) walk(open + 1, j - 1);
      } else if (!selector.startsWith(':root') && !selector.includes('is-theme-dark')) {
        rules.push({ file, line: lineAt(selectorStart), selector, body });
      }
      i = j;
    }
  };
  walk(0, css.length);
  return rules;
}

/** 提取「暗色覆盖」选择器集合：`body.is-theme-dark X` → X（规范化）。 */
export function collectDarkSelectors(files: { file: string; css: string }[]): Set<string> {
  const set = new Set<string>();
  for (const { css } of files) {
    const clean = stripComments(css);
    for (const m of clean.matchAll(/body\.is-theme-dark([^{}]*)\{/g)) {
      for (const one of m[1].split(',')) {
        // 必须先 trim 再去前缀：多行分组选择器（`body.is-theme-dark A,\nbody.is-theme-dark B`）
        // 的第二段以换行开头，^ 锚点会失配，导致 B 被误判成「没覆盖」。
        const norm = one.trim().replace(/^body\.is-theme-dark/, '').replace(/\s+/g, ' ').trim();
        if (norm) set.add(norm);
      }
    }
  }
  return set;
}

/** 本仓的既有写法：同一元素重复一次类名来抬高特异性，绕开两份 CSS 的打包顺序
 *  （见 `frontend/components/room-organizer/panels/workbench-shelf.css` 的 `.sc-lib-search.sc-lib-search`）。
 *  它描述的仍是同一个元素，所以比较前先折叠成一次——否则门禁会反过来惩罚遵循仓库惯例的暗色覆盖。 */
function collapseRepeatedClasses(selector: string): string {
  let out = selector;
  for (;;) {
    const next = out.replace(/(\.[-_a-zA-Z][\w-]*)\1/g, '$1');
    if (next === out) return out;
    out = next;
  }
}

/** 元素身份：末级复合选择器（去掉祖先与伪类）。
 *  末级只有标签名（button / li / svg / path）时太笼统——全库到处都有 `… button`，
 *  用它判定会假阴性（曾把 `.sc-map-legend > button` 的白底判成已覆盖）。此时退回整条选择器。 */
function lastCompound(selector: string): string {
  const s = collapseRepeatedClasses(selector.replace(/\s+/g, ' ').trim());
  const parts = s.split(' ');
  let last = parts[parts.length - 1] ?? '';
  if (/^[>+~]$/.test(last)) last = parts[parts.length - 2] ?? '';
  const bare = collapseRepeatedClasses(
    last
      .replace(/::?[a-zA-Z-]+(\([^)]*\))?/g, '')
      .replace(/\[[^\]]*\]/g, '')
      .trim(),
  );
  return /[.#[]/.test(bare) ? bare : s;
}

/** 浅色选择器是否被某个暗色选择器兜住：末级复合选择器相同（同一元素）即算覆盖。 */
export function isCovered(lightSel: string, darkSelectors: Set<string>): boolean {
  const light = lastCompound(lightSel);
  if (!light) return false;
  for (const dark of darkSelectors) {
    const darkLast = lastCompound(dark);
    if (darkLast && darkLast === light) return true;
  }
  return false;
}

function declsOf(body: string): { prop: string; value: string }[] {
  const out: { prop: string; value: string }[] = [];
  for (const part of body.split(';')) {
    const at = part.indexOf(':');
    if (at < 0) continue;
    const prop = part.slice(0, at).trim().toLowerCase();
    const value = part.slice(at + 1).trim();
    if (!prop || !value || prop.startsWith('--')) continue;
    out.push({ prop, value });
  }
  return out;
}

/** 去掉 var(--tok, <fallback>) 的兜底值，只留真正写死的颜色。 */
export function stripVarFallback(value: string): string {
  let out = value;
  let i = 0;
  while (i < out.length) {
    const at = out.indexOf('var(', i);
    if (at < 0) break;
    let depth = 0;
    let j = at;
    for (; j < out.length; j += 1) {
      if (out[j] === '(') depth += 1;
      else if (out[j] === ')') { depth -= 1; if (!depth) break; }
    }
    const inner = out.slice(at + 4, j);
    const comma = inner.indexOf(',');
    if (comma >= 0) out = out.slice(0, at + 4) + inner.slice(0, comma) + out.slice(j);
    i = at + 4;
  }
  return out;
}

const NAMED_HEX: Record<string, string> = {
  white: '#ffffff', black: '#000000', silver: '#c0c0c0', gainsboro: '#dcdcdc', whitesmoke: '#f5f5f5',
};

function clamp255(v: number): number {
  return Math.max(0, Math.min(255, Math.round(v)));
}

/** 把字面色归一成 #rrggbb；半透明（α<0.85）的色纱返回 null——那是刻意的装饰层。 */
export function toHex(literal: string): string | null {
  const text = literal.trim().toLowerCase();
  if (NAMED_HEX[text]) return NAMED_HEX[text];
  if (text.startsWith('#')) {
    let h = text.slice(1);
    if (h.length === 3) h = h.split('').map((c) => c + c).join('');
    if (h.length === 8) {
      if (Number.parseInt(h.slice(6), 16) / 255 < 0.85) return null;
      h = h.slice(0, 6);
    }
    return h.length === 6 && !/[^0-9a-f]/.test(h) ? `#${h}` : null;
  }
  const rgb = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+)%?)?\s*\)$/.exec(text);
  if (rgb) {
    const alpha = rgb[4] === undefined ? 1 : Number(rgb[4]) > 1 ? Number(rgb[4]) / 100 : Number(rgb[4]);
    if (alpha < 0.85) return null;
    return `#${[rgb[1], rgb[2], rgb[3]].map((v) => clamp255(Number(v)).toString(16).padStart(2, '0')).join('')}`;
  }
  const hsl = /^hsla?\(\s*([\d.]+)(?:deg)?[\s,]+([\d.]+)%[\s,]+([\d.]+)%(?:\s*[,/]\s*([\d.]+)%?)?\s*\)$/.exec(text);
  if (hsl) {
    const alpha = hsl[4] === undefined ? 1 : Number(hsl[4]) > 1 ? Number(hsl[4]) / 100 : Number(hsl[4]);
    if (alpha < 0.85) return null;
    const h = Number(hsl[1]) / 360;
    const s = Number(hsl[2]) / 100;
    const l = Number(hsl[3]) / 100;
    const k = (n: number): number => (n + h * 12) % 12;
    const a = s * Math.min(l, 1 - l);
    const f = (n: number): number => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
    return `#${[f(0), f(8), f(4)].map((v) => clamp255(v * 255).toString(16).padStart(2, '0')).join('')}`;
  }
  return null;
}

export interface AnalyzeOptions {
  /** 仓库根（含 frontend/ 的那一层）。 */
  root: string;
  /** 需要检查的 CSS 文件绝对路径。 */
  files: string[];
  /** 全库所有 CSS 绝对路径（用于收集暗色覆盖，含作用域外文件）。 */
  allCss: string[];
}

/**
 * 返回「未适配的字面色声明」。已覆盖 / 刻意保留的不返回——刻意保留由调用方按台账核销。
 */
export function analyze(opts: AnalyzeOptions): { hits: LiteralHit[]; darkSelectorCount: number } {
  const read = (p: string): string => readFileSync(p, 'utf8').replace(/\r\n/g, '\n');
  const darkSelectors = collectDarkSelectors(opts.allCss.map((f) => ({ file: f, css: read(f) })));
  const hits: LiteralHit[] = [];

  for (const abs of opts.files) {
    const rel = relative(opts.root, abs).split(sep).join('/');
    const raw = read(abs);
    for (const rule of parseRules(rel, raw)) {
      // 选择器列表逐条判定：整条规则只要有任一变体被兜住就放行该声明（宁可漏报）
      const selectors = rule.selector.split(',').map((s) => s.replace(/\s+/g, ' ').trim()).filter(Boolean);
      if (selectors.some((s) => isCovered(s, darkSelectors))) continue;
      for (const { prop, value } of declsOf(rule.body)) {
        const isSurface = SURFACE_PROPS.has(prop);
        const isText = TEXT_PROPS.has(prop);
        if (!isSurface && !isText) continue;
        if (/gradient|url\(/.test(value)) continue; // 渐变 / 贴图：装饰层，不参与翻转
        const stripped = stripVarFallback(value);
        if (stripped.includes('var(')) continue; // 值里仍有真实 token：跟着 token 翻转，不是字面色
        const literal = LITERAL_RE.exec(stripped)?.[0];
        if (!literal) continue;
        const hex = toHex(literal);
        if (!hex) continue;
        const ratio = contrastRatio(hex, DARK_PLANE);
        if (ratio === null) continue;
        const suggested = L1_SUGGEST[hex] ?? null;
        const sat = saturation(hex) ?? 0;
        if (isSurface && ratio > CONTRAST_THRESHOLD && sat < NEUTRAL_SATURATION) {
          // 浅色 + 近中性 = 暗色下会是一块亮斑（品牌蓝底、绿底这类饱和色不算）
          hits.push({ file: rel, line: rule.line, selector: rule.selector, prop, value, literal, kind: '浅面板', suggested });
        } else if (isText && ratio < CONTRAST_THRESHOLD) {
          // 与暗色纸面对比不足 = 读不出来
          hits.push({ file: rel, line: rule.line, selector: rule.selector, prop, value, literal, kind: '深文字', suggested });
        }
      }
    }
  }
  return { hits, darkSelectorCount: darkSelectors.size };
}

/** 递归收集 CSS 文件。 */
export function walkCss(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    // `.next-dev` 是 dev 构建的产物目录，里面有打包后的组件 CSS。
    // 不排除它会把「产物里的暗色覆盖」算进覆盖集，让真实命中被误判成已覆盖（实测 41 → 36）。
    if (/^(node_modules|\.next|\.next-dev|out|\.zwork|\.temp)$/.test(entry)) continue;
    const p = join(dir, entry);
    const st = statSync(p);
    if (st.isDirectory()) walkCss(p, out);
    else if (entry.endsWith('.css')) out.push(p);
  }
  return out;
}

/** 主题作用域：会挂在 body.is-theme-dark 下的工作台 chrome（含 portal 到 body 的对话框）。 */
export const THEME_SCOPE_PREFIXES = [
  'components/room-organizer/',
  'components/pay/',
  'components/capture-guide/',
  'app/globals.css',
  'app/cloud.css',
];

/** 明确不治理的路径（附理由，写进规范，避免「看起来漏了」）。 */
export const OUT_OF_SCOPE: Record<string, string> = {
  'app/site/': '场地分享独立整页，无 is-theme-dark 类',
  'app/review/': '客户分享查看页，保持浅色',
  'app/cases/': '案例营销页',
  'app/tdt-probe/': '天地图探针页',
  'app/pricing/': '定价营销页',
  'app/guide/': '采集引导独立页（工作台内的采集面板另算）',
  'public/': '官网 showcase 静态资源',
};

export function inThemeScope(rel: string): boolean {
  if (Object.keys(OUT_OF_SCOPE).some((p) => rel.startsWith(p))) return false;
  return THEME_SCOPE_PREFIXES.some((p) => rel.startsWith(p));
}

export function repoRoot(): string {
  return join(dirname(fileURLToPath(import.meta.url)), '..', '..');
}

/** 一次完整分析：扫主题作用域内文件，用全库 CSS 收集暗色覆盖。 */
export function analyzeWorkspace(root = repoRoot()): { hits: LiteralHit[]; scopedFileCount: number } {
  const frontend = join(root, 'frontend');
  const allCss = walkCss(frontend);
  const rel = (abs: string): string => relative(root, abs).split(sep).join('/');
  const files = allCss.filter((abs) => {
    const r = rel(abs).replace(/^frontend\//, '');
    return inThemeScope(r);
  });
  const { hits } = analyze({ root, files, allCss });
  return { hits, scopedFileCount: files.length };
}

/* 直接执行时打印报告：node --experimental-strip-types frontend/lib/theme-coverage.ts */
if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop() ?? '')) {
  const { hits, scopedFileCount } = analyzeWorkspace();
  const byFile = new Map<string, LiteralHit[]>();
  for (const hit of hits) byFile.set(hit.file, [...(byFile.get(hit.file) ?? []), hit]);
  console.log(`作用域内 CSS 文件 ${scopedFileCount} 个；未适配字面色声明 ${hits.length} 条\n`);
  for (const [file, list] of [...byFile.entries()].sort((a, b) => b[1].length - a[1].length)) {
    console.log(`${file}  (${list.length})`);
    for (const hit of list.slice(0, 200)) {
      console.log(`  L${hit.line} [${hit.kind}] ${hit.selector} { ${hit.prop}: ${hit.value} }  literal=${hit.literal}${hit.suggested ? ` → var(--${hit.suggested})` : ''}`);
    }
  }
}
