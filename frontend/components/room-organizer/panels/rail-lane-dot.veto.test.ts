/**
 * 左轨状态点否决护栏（2026-12-05 第二十二批）。
 *
 * 2026-11-18 产品否决：左轨状态点已从轨上撤下——绿点没有产品说明，也不表示未读条数，
 * 工作台不再挂这枚 9px 圆点（车道忙闲仍记在 `lane-status` 里，供面板自己用）。
 * 对应 AGENTS §九「用户否决过的 UI 件不落码」：这里把「不得再挂载」钉成常驻闸，
 * 谁把它画回角标立刻红。纯 fs 扫描，跑 node 环境（jsdom 下 `import.meta.url` 不是 file:）。
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const FRONTEND_ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const SOURCE_ROOTS = ['app', 'components', 'lib'] as const;
const SELF = 'components/room-organizer/panels/rail-lane-dot.tsx';

function isSourceFile(name: string): boolean {
  if (!/\.(ts|tsx)$/.test(name)) return false;
  if (/\.d\.ts$/.test(name)) return false;
  if (/\.test\.(ts|tsx)$/.test(name)) return false;
  return true;
}

function* walk(dir: string): Generator<string> {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      if (entry === 'node_modules' || entry === '__testfixtures__') continue;
      yield* walk(full);
      continue;
    }
    if (isSourceFile(entry)) yield full;
  }
}

/** 全仓生产源码里引用了 RailLaneDot 的文件（不含它自己的模块）。 */
function referencingFiles(): string[] {
  const hits: string[] = [];
  for (const root of SOURCE_ROOTS) {
    for (const file of walk(join(FRONTEND_ROOT, root))) {
      const rel = relative(FRONTEND_ROOT, file).split(sep).join('/');
      if (rel === SELF) continue;
      if (readFileSync(file, 'utf8').includes('RailLaneDot')) hits.push(rel);
    }
  }
  return hits;
}

describe('否决护栏：左轨状态点不再挂载', () => {
  it('全仓生产源码里没有任何地方再引用 RailLaneDot', () => {
    expect(referencingFiles()).toEqual([]);
  });
});
