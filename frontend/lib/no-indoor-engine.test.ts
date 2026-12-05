import { readdirSync, readFileSync } from 'node:fs';
import type { Dirent } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * S1 / E 的**源码级反向守卫**（2026-12-05 新增）。
 *
 * 为什么要有这条：解耦终线里最容易悄悄回流的不是业务逻辑，而是「再补一个二分判断」——
 * 有人重新引入 `isOutdoorProject(...) ? ... : ...` 或把退役的室内壳体窗口塞回来，
 * 类型检查、全量测试都不会红，只有真机看着不对。所以这里直接扫生产源码。
 *
 * 口径：
 * - 只扫 `components/`、`lib/`、`app/`，跳过测试文件、`node_modules`、构建产物目录；
 * - 命中即失败，并打印文件:行号 + 该行内容，便于定位；
 * - 新增**保留白名单**（如户外围墙、出入口节点相关）时不要放宽到整串匹配，先改名避开。
 */

const ROOTS = ['components', 'lib', 'app'];
const SKIP_DIR_SEGMENTS = ['node_modules', '.next', '.next-dev', '.next-f41', '.next-f42', '.next-banner', 'out', '__snapshots__'];
const TEST_FILE = /\.(test|spec)\.(ts|tsx)$/;

/** 已退役、不得回流的符号。`sc-scene-viewport` / `drawWallMode` = 室内 3D/2D 壳体；其余 = 二分判断。 */
const FORBIDDEN = [
  { token: 'sc-scene-viewport', why: '室内 3D 壳体窗口已退役（S1/E2）' },
  { token: 'drawWallMode', why: '室内拉墙模式已退役（S1）' },
  { token: 'isOutdoorProject', why: '户外/室内二分判断已退役（E）' },
  { token: 'seededPlanFromLayout', why: '从 layout 播种 plan 的镜像通路已退役（E）' },
] as const;

function collectSources(root: string): string[] {
  const files: string[] = [];
  const walk = (dir: string): void => {
    let entries: Dirent[];
    try {
      entries = readdirSync(dir, { withFileTypes: true }) as Dirent[];
    } catch {
      return; // 目录不存在（例如某些分支没有 app/）= 没有源码可扫
    }
    for (const entry of entries) {
      const name = String(entry.name);
      if (SKIP_DIR_SEGMENTS.some(segment => name === segment)) continue;
      const full = join(dir, name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (TEST_FILE.test(name)) continue;
      if (!/\.(ts|tsx)$/.test(name)) continue;
      files.push(full);
    }
  };
  walk(root);
  return files;
}

interface Hit {
  file: string;
  line: number;
  text: string;
}

function scan(needle: string): Hit[] {
  const hits: Hit[] = [];
  for (const root of ROOTS) {
    for (const file of collectSources(root)) {
      const content = readFileSync(file, 'utf8');
      if (!content.includes(needle)) continue;
      content.split(/\r?\n/).forEach((text, index) => {
        if (text.includes(needle)) hits.push({ file: relative(process.cwd(), file), line: index + 1, text: text.trim() });
      });
    }
  }
  return hits;
}

describe('已退役符号不得回流（源码级守卫）', () => {
  it('生产源码里扫得到源码（守卫本身不是空跑）', () => {
    expect(collectSources('components').length).toBeGreaterThan(100);
    expect(collectSources('lib').length).toBeGreaterThan(10);
  });

  for (const { token, why } of FORBIDDEN) {
    it(`不得出现 ${token}（${why}）`, () => {
      const hits = scan(token);
      const detail = hits.map(hit => `${hit.file}:${hit.line} ${hit.text}`).join('\n');
      expect(detail, `${token} 又回来了：\n${detail}`).toBe('');
    });
  }
});
