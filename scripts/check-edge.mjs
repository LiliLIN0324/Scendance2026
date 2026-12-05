#!/usr/bin/env node
// check:edge 的包装：把 Deno 缓存固定在仓库内。
//
// 为什么：本机全局缓存 %LOCALAPPDATA%\deno 对 deno 子进程不可写
// （failed to create directory ... os error 5）。手工 New-Item 能建目录，
// 但 deno 自己建缓存目录就被拒——这不是项目代码问题，是环境权限。
// 仓库里 .deno-cache/ 已进 .gitignore；把 DENO_DIR 默认指到那里，
// `npm run check:edge` 才能稳定跑，不依赖每次手设环境变量。
//
// 已显式设置 DENO_DIR 时不覆盖：验证「真的类型检查过」时要用全新缓存目录
// （deno check 命中 check_cache_v2 时会一行不输出、exit 0，绿灯不代表检查过）。
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const entrypoints = [
  'supabase/functions/scene-api/index.ts',
  'supabase/functions/generation-worker/index.ts',
  'supabase/functions/reconstruction-worker/index.ts',
  'supabase/functions/conversation-api/index.ts',
  'supabase/functions/pay-api/index.ts',
];

const env = { ...process.env };
if (!env.DENO_DIR) env.DENO_DIR = join(root, '.deno-cache');

// Windows 上 deno 由 node_modules/.bin/deno.cmd 提供，直接 spawn 需要 shell。
const localBin = join(root, 'node_modules', '.bin', process.platform === 'win32' ? 'deno.cmd' : 'deno');
const command = existsSync(localBin) ? localBin : 'deno';

const result = spawnSync(
  command,
  ['check', '--config', 'supabase/functions/deno.json', ...entrypoints],
  { cwd: root, env, stdio: 'inherit', shell: process.platform === 'win32' },
);

if (result.error) {
  console.error(`check:edge 启动 deno 失败：${result.error.message}`);
  process.exit(1);
}
process.exit(result.status ?? 1);
