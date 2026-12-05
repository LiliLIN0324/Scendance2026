import { readFileSync } from 'node:fs';
import { readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Dirent } from 'node:fs';

/**
 * S3 围栏（2026-12-05）：`RoomLayout` 类型的解耦进度**只减不增**。
 *
 * 为什么需要这条：S3 真正的工作量不是「删一个 store」，而是把 `RoomLayout` 这个旧壳类型
 * 从 174 个生产文件里逐批拔掉（2026-12-05 实测 854 处 / 174 文件）。没有围栏时，
 * 每加一个面板就顺手 `import type { RoomLayout }`，存量只涨不落——解耦永远在原地。
 *
 * 口径：
 * - 生产源码（`components/` `lib/` `app/`，排除 `*.test.*` / `*.spec.*`）里出现 `RoomLayout`
 *   的文件集合，必须 ⊆ 基线清单 `lib/__fixtures__/room-layout-baseline.json`；
 * - **只减不增**：新增文件命中即失败；
 * - 把文件里的 `RoomLayout` 删干净后，请同步从基线里删掉该路径（那是进度，不是放宽口径）；
 * - 基线收紧不允许「把某个文件加回去」——遇到确实要用的情况，先把用途写进
 *   `docs/plans/2026-12-02-decouple-final-goal.md` 的 S3 段再改基线，让增长有据可查。
 */

const ROOTS = ['components', 'lib', 'app'];
const SKIP_DIR_SEGMENTS = ['node_modules', '.next', '.next-dev', '.next-f41', '.next-f42', '.next-f47', '.next-banner', 'out', '__snapshots__'];
const TEST_FILE = /\.(test|spec)\.(ts|tsx)$/;
const TOKEN = /\bRoomLayout\b/;

function collectSources(root: string): string[] {
  const files: string[] = [];
  const walk = (dir: string): void => {
    let entries: Dirent[];
    try {
      entries = readdirSync(dir, { withFileTypes: true }) as Dirent[];
    } catch {
      return;
    }
    for (const entry of entries) {
      const name = String(entry.name);
      if (SKIP_DIR_SEGMENTS.some(segment => name === segment)) continue;
      const full = join(dir, name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (TEST_FILE.test(name) || !/\.(ts|tsx)$/.test(name)) continue;
      files.push(full);
    }
  };
  walk(root);
  return files;
}

function currentFiles(): string[] {
  const hits: string[] = [];
  for (const root of ROOTS) {
    for (const file of collectSources(root)) {
      if (TOKEN.test(readFileSync(file, 'utf8'))) hits.push(relative(process.cwd(), file).replace(/\\/g, '/'));
    }
  }
  return hits.sort();
}

const baseline = (JSON.parse(readFileSync(join('lib', '__fixtures__', 'room-layout-baseline.json'), 'utf8')) as {
  baselineFiles: string[];
}).baselineFiles;

describe('S3 围栏：RoomLayout 类型只减不增', () => {
  it('基线清单本身可读且非空', () => {
    expect(baseline.length).toBeGreaterThan(100);
    expect(new Set(baseline).size).toBe(baseline.length);
  });

  it('不得有新文件引入 RoomLayout（存量只减不增）', () => {
    const known = new Set(baseline);
    const offenders = currentFiles().filter(file => !known.has(file));
    expect(offenders, `新增了 RoomLayout 引用，请先按 S3 口径登记用途再改基线：\n${offenders.join('\n')}`).toEqual([]);
  });

  it('基线里的文件如果已经删干净 RoomLayout，必须同步从基线删掉（进度要可见）', () => {
    const present = new Set(currentFiles());
    const stale = baseline.filter(file => !present.has(file));
    expect(stale, `下列文件已在源码里不再出现 RoomLayout，请从基线移除（这属于进度，不是放宽）：\n${stale.join('\n')}`).toEqual([]);
  });
});
