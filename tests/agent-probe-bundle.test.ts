import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

// 2026-11-30：本仓唯一能端到端跑 Agent 的浏览器夹具曾因内联 stub 漂移而失效
// （5 个 esbuild 构建错误 + 1 个运行期崩溃），且没有任何检查会变红。
// 这条用例把「探针必须还能构建」变成 CI 事实：产品代码只要从 `../contexts` 或
// `./creative-studio` 多导入一个导出，esbuild 就会在这里报错。
const require = createRequire(import.meta.url);
const { buildProbeBundle } = require('../frontend/scripts/local-agent-probe-entry.cjs') as {
  buildProbeBundle: () => Promise<{ errors: unknown[]; warnings: unknown[]; outputFiles: { text: string }[] }>;
};

describe('Agent 浏览器探针的构建契约', () => {
  it('内联 stub 与产品代码导入保持同步', async () => {
    const result = await buildProbeBundle();
    expect(result.errors).toEqual([]);
    expect(result.outputFiles[0]?.text.length ?? 0).toBeGreaterThan(10_000);
  }, 120_000);
});
