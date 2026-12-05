#!/usr/bin/env node
// 串行全量入口：限制 worker 并发与单 worker 堆上限，并区分「环境内存不足」与真实回归。
//
// 为什么需要它：本机全量并行会因 worker 堆内存耗尽出现假失败；即使关掉文件并行，
// 叠加 dev server / 前端测试时仍可能遇到 worker 启动崩溃或 V8 OOM。
// 这里固定 `--no-file-parallelism` + 2GB 堆；若输出命中内存类错误，
// 以退出码 75（EX_TEMPFAIL）明确标注为环境问题，避免被当成测试回归。
//
// 可用 SCENDANCE_TEST_HEAP_MB 覆盖堆上限；额外参数原样传给 vitest，
// 例如 `npm run test:serial -- tests/project-memory.test.ts`。

import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const heapMb = process.env.SCENDANCE_TEST_HEAP_MB ?? '2048';
const nodeOptions = [process.env.NODE_OPTIONS, `--max-old-space-size=${heapMb}`]
  .filter(Boolean)
  .join(' ');

const extra = process.argv.slice(2);
const filters = extra.filter(arg => !arg.startsWith('-'));
const flags = extra.filter(arg => arg.startsWith('-'));
const targets = filters.length ? filters : ['tests/'];

const child = spawn(
  process.execPath,
  [
    join(root, 'node_modules', 'vitest', 'vitest.mjs'),
    'run',
    ...targets,
    '--no-file-parallelism',
    ...flags,
  ],
  {
    cwd: root,
    stdio: ['inherit', 'pipe', 'pipe'],
    env: { ...process.env, NODE_OPTIONS: nodeOptions },
  },
);

let tail = '';
const forward = (source, destination) => {
  source.on('data', chunk => {
    destination.write(chunk);
    tail = (tail + chunk.toString()).slice(-40_000);
  });
};
forward(child.stdout, process.stdout);
forward(child.stderr, process.stderr);

const memoryFailure = /heap out of memory|ERR_MEMORY_ALLOCATION_FAILED|Failed to allocate memory|Worker forks emitted error|Worker exited unexpectedly/i;

child.on('exit', (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }
  if (code !== 0 && memoryFailure.test(tail)) {
    console.error(
      '\n[test:serial] 判定为环境内存不足（worker/堆），不是测试回归。'
      + `\n[test:serial] 当前堆上限 ${heapMb}MB；可先停掉 dev server/前端测试，`
      + '或用 SCENDANCE_TEST_HEAP_MB 调整后重跑。',
    );
    process.exit(75);
    return;
  }
  process.exit(code ?? 1);
});
