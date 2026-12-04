/**
 * 图标登记护栏（2026-12-05 第十七批抓到的真实缺陷）。
 *
 * 背景：`MaterialSymbol` 的码点表注释写着「未登记的名字会静默渲染成空白」，开发态只打一条
 * console.warn。结果三处生产界面一直在空着，直到写测试时 stderr 打出告警才被发现：
 * - `capture-guide/receipt-card.tsx` 的 `share` → 改 `ios_share`；
 * - `capture-guide/scene-export.tsx` 的 `fact_check` → 改 `assignment_turned_in`；
 * - `business/layout-preview.tsx`（分享查看器「正视 / 45°」两枚按钮）的 `view_agenda` / `3d_rotation`
 *   → `3d_rotation` 的官方 fill SVG 早就在磁盘上、只是漏登记，补进 filled 集即恢复原图标；
 *   `view_agenda` 无字形无 SVG，换成已登记的 `crop_square`；
 * - `solid-icons.tsx` 的 `Pin`（会话历史面板置顶图钉 / 置顶按钮在用）用 `push_pin` → 改 `location_on`。
 *
 * 这个套件把「名字必须已登记」钉成常驻闸：
 * 1. 码点表 / IconPark 放大镜 / filled SVG 三张表解析出的名字是唯一真值；
 * 2. filled 集每个名字的 `public/material-symbols/rounded/<name>-fill.svg` 必须在磁盘上；
 * 3. 全仓 `<MaterialSymbol …>` 的字面量名字（三元表达式里的比较值会被剥掉）必须已登记；
 * 4. `makeSolidIcon('…')` 的名字必须已登记——只有 `ArrowUpDown`（`swap_vert`，无字形无 SVG、
 *    无语义等价的已登记名）留作显式例外，并断言它保持零引用（一旦有人开始用立刻红）；
 * 5. 已登记的每个名字渲染出来都不是空的；
 * 6. 未登记名字在开发态必须打 console.error（本地走查按 error 计数，空白图标会打红闸）。
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { OUTDOOR_TOOL_ICONS } from '@/components/room-organizer/components/outdoor-tool-icons';
import { MaterialSymbol } from '@/components/room-organizer/panels/material-symbol';

const FRONTEND_ROOT = fileURLToPath(new URL('..', import.meta.url));
const SOURCE_ROOTS = ['app', 'components', 'lib'] as const;

/** 已登记但仍用未登记名字、且当前零引用的 solid 图标导出（待补字形或换名，留人 review）。 */
const UNREGISTERED_BUT_UNUSED: Record<string, string> = {
  swap_vert: 'ArrowUpDown',
};

function read(relativePath: string): string {
  return readFileSync(join(FRONTEND_ROOT, ...relativePath.split('/')), 'utf8');
}

function isSourceFile(name: string): boolean {
  if (!/\.(ts|tsx)$/.test(name)) return false;
  if (/\.d\.ts$/.test(name)) return false;
  if (/\.test\.(ts|tsx)$/.test(name)) return false;
  return true;
}

function listSourceFiles(): string[] {
  const out: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir)) {
      if (entry === 'node_modules' || entry === '__testfixtures__' || entry.startsWith('.')) continue;
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) { walk(full); continue; }
      if (isSourceFile(entry)) out.push(relative(FRONTEND_ROOT, full).split(sep).join('/'));
    }
  };
  for (const root of SOURCE_ROOTS) walk(join(FRONTEND_ROOT, root));
  return out;
}

const codepointSource = read('components/material-symbol-codepoints.ts');
const symbolSource = read('components/room-organizer/panels/material-symbol.tsx');

function parseCodepointNames(): string[] {
  return [...codepointSource.matchAll(/'([a-z0-9_]+)':\s*0x[0-9a-f]+/g)].map(match => match[1]);
}

function parseLoupeNames(): string[] {
  const block = symbolSource.slice(symbolSource.indexOf('const ICON_PARK_LOUPE_PATHS'), symbolSource.indexOf('const MATERIAL_SYMBOL_FILLED_SVG_ASSETS'));
  return [...block.matchAll(/^\s{2}([a-z0-9_]+):\s*\{/gm)].map(match => match[1]);
}

function parseFilledNames(): string[] {
  const start = symbolSource.indexOf('const MATERIAL_SYMBOL_FILLED_SVG_ASSETS');
  const block = symbolSource.slice(start, symbolSource.indexOf(']);', start));
  return [...block.matchAll(/'([a-z0-9_]+)'/g)].map(match => match[1]);
}

const CODEPOINT_NAMES = parseCodepointNames();
const LOUPE_NAMES = parseLoupeNames();
const FILLED_NAMES = parseFilledNames();
const REGISTERED = new Set([...CODEPOINT_NAMES, ...LOUPE_NAMES, ...FILLED_NAMES]);

/** 取 `name={…}` 的大括号内容（按配对花括号切，避免表达式里的 `}` 提前截断）。 */
function braceExpression(tag: string): string | null {
  const open = tag.indexOf('name={');
  if (open < 0) return null;
  let depth = 0;
  for (let index = open + 'name='.length; index < tag.length; index += 1) {
    if (tag[index] === '{') depth += 1;
    else if (tag[index] === '}') {
      depth -= 1;
      if (depth === 0) return tag.slice(open + 'name={'.length, index);
    }
  }
  return null;
}

/** 剥掉比较运算两侧的字符串（`preset === 'front'` 里的 'front' 不是图标名）。 */
function stripComparisons(expression: string): string {
  return expression
    .replace(/(===|!==|==|!=)\s*('[^']*'|"[^"]*")/g, ' ')
    .replace(/('[^']*'|"[^"]*")\s*(===|!==|==|!=)/g, ' ');
}

/** 一个 `<MaterialSymbol …/>` 标签里出现的图标名字面量。 */
function namesInTag(tag: string): string[] {
  const quoted = tag.match(/name="([^"]*)"|name='([^']*)'/);
  if (quoted) return [quoted[1] ?? quoted[2]];
  const expression = braceExpression(tag);
  if (expression === null) return [];
  return [...stripComparisons(expression).matchAll(/'([^']*)'|"([^"]*)"/g)].map(match => match[1] ?? match[2]);
}

function materialSymbolNames(file: string): string[] {
  const source = read(file);
  const names: string[] = [];
  for (const match of source.matchAll(/<MaterialSymbol\b([\s\S]*?)\/>/g)) {
    names.push(...namesInTag(`<MaterialSymbol${match[1]}/>`));
  }
  return names;
}

const SOURCE_FILES = listSourceFiles();

describe('图标登记表自洽', () => {
  it('三张表都解析出名字，唯一名合计稳定在 112', () => {
    expect(CODEPOINT_NAMES).toHaveLength(108);
    expect(LOUPE_NAMES).toHaveLength(3);
    expect(FILLED_NAMES).toHaveLength(30);
    expect(REGISTERED.size).toBe(112);
  });

  it('3d_rotation 已登记进 filled 集（官方 fill SVG 早就在磁盘上，之前漏登记导致「45°」按钮空白）', () => {
    expect(FILLED_NAMES).toContain('3d_rotation');
    expect(CODEPOINT_NAMES).not.toContain('3d_rotation');
  });

  it('filled 集每个名字的官方 rounded fill SVG 都在磁盘上', () => {
    const missing = FILLED_NAMES.filter(name => !existsSync(join(FRONTEND_ROOT, 'public', 'material-symbols', 'rounded', `${name}-fill.svg`)));
    expect(missing).toEqual([]);
  });

  it('已登记的每个名字渲染出来都不是空白', () => {
    const blank = [...REGISTERED].filter(name => {
      const markup = renderToStaticMarkup(<MaterialSymbol name={name}/>);
      return !(markup.includes('<svg') || markup.includes('mask-image') || /[^\x00-\x7F]/.test(markup));
    });
    expect(blank).toEqual([]);
  });
});

describe('全仓图标名都已登记', () => {
  it('源码里没有任何未登记的 <MaterialSymbol name=…> 字面量', () => {
    const offenders: string[] = [];
    for (const file of SOURCE_FILES) {
      for (const name of materialSymbolNames(file)) {
        if (!REGISTERED.has(name)) offenders.push(`${file} → ${name}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('分享查看器的三枚视角按钮（正视 / 俯视 / 45°）加导出钮都能渲染出图形', () => {
    const names = materialSymbolNames('components/business/layout-preview.tsx');
    expect(names).toHaveLength(4);
    expect(names).not.toContain('view_agenda');
    for (const name of names) {
      expect(REGISTERED.has(name)).toBe(true);
      const markup = renderToStaticMarkup(<MaterialSymbol name={name}/>);
      expect(markup.includes('<svg') || markup.includes('mask-image') || /[^\x00-\x7F]/.test(markup)).toBe(true);
    }
  });

  it('会话历史面板的置顶图钉用已登记名字（push_pin 无字形无 SVG，曾静默空白）', () => {
    const source = read('components/solid-icons.tsx');
    const pin = source.match(/export const Pin = makeSolidIcon\('([a-z0-9_]+)'\)/);
    expect(pin).not.toBeNull();
    expect(REGISTERED.has(pin![1])).toBe(true);
    expect(read('components/room-organizer/panels/session-history-panel.tsx')).toContain('Pin');
  });

  it('户外右轨统一图标表的值都已登记', () => {
    expect(Object.values(OUTDOOR_TOOL_ICONS).every(name => REGISTERED.has(name))).toBe(true);
  });

  it('智能分区三种形态的图标都已登记', () => {
    const names = [...read('components/room-organizer/components/smart-zone-controls.tsx').matchAll(/icon:\s*'([a-z0-9_]+)'/g)].map(match => match[1]);
    expect(names).toEqual(['groups', 'grid_view', 'grid_on']);
    expect(names.every(name => REGISTERED.has(name))).toBe(true);
  });

  it('solid 图标工厂的名字都已登记，例外只有零引用的 ArrowUpDown', () => {
    const source = read('components/solid-icons.tsx');
    const pairs = [...source.matchAll(/export const (\w+) = makeSolidIcon\('([a-z0-9_]+)'\)/g)].map(match => ({ exportName: match[1], iconName: match[2] }));
    expect(pairs.length).toBeGreaterThan(90);
    const unregistered = pairs.filter(pair => !REGISTERED.has(pair.iconName));
    expect(unregistered.map(pair => `${pair.exportName}=${pair.iconName}`).sort()).toEqual(
      Object.entries(UNREGISTERED_BUT_UNUSED).map(([iconName, exportName]) => `${exportName}=${iconName}`).sort(),
    );
  });

  it('例外导出在 app|components|lib 下仍然零引用（一旦被用就红）', () => {
    const used: string[] = [];
    for (const [iconName, exportName] of Object.entries(UNREGISTERED_BUT_UNUSED)) {
      const pattern = new RegExp(`(?<![A-Za-z0-9_$])${exportName}(?![A-Za-z0-9_$])`);
      for (const file of SOURCE_FILES) {
        if (file === 'components/solid-icons.tsx') continue;
        if (pattern.test(read(file))) used.push(`${iconName} → ${file}`);
      }
    }
    expect(used).toEqual([]);
  });
});

describe('未登记名字在开发态必须报错', () => {
  it('未登记名字打 console.error 且渲染为空', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const markup = renderToStaticMarkup(<MaterialSymbol name="definitely_not_registered_icon"/>);
      expect(error).toHaveBeenCalledWith('[MaterialSymbol] 未登记的图标名：definitely_not_registered_icon');
      expect(markup).not.toMatch(/[^\x00-\x7F]/);
      expect(markup).not.toContain('<svg');
      expect(markup).not.toContain('mask-image');
    } finally {
      error.mockRestore();
    }
  });

  it('已登记名字不打错误日志', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      renderToStaticMarkup(<MaterialSymbol name="grid_view"/>);
      expect(error).not.toHaveBeenCalled();
    } finally {
      error.mockRestore();
    }
  });
});
