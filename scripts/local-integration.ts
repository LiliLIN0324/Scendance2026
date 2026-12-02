import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { startLocalServer, testAccounts, testPublicKey } from '../tests/local-server.ts';
import { owner, studio, scene } from '../tests/fixtures.ts';
import { tetrahedron } from '../tests/model-fixture.ts';
import { assetRecord } from '../supabase/functions/_shared/assets.ts';
import { packGltf, validateModel } from '../supabase/functions/_shared/models.ts';

// dev:integration 不带 --env-file，根 .env.local 不会被 Node 自动加载；这里手动解析注入。
// shell 已显式设置的变量不被覆盖。仅本地联调用；被 gitignore 的是 .env.local，不是本脚本。
const scriptDir = dirname(fileURLToPath(import.meta.url));
const envFile = join(scriptDir, '..', '.env.local');
try {
  const text = await readFile(envFile, 'utf8');
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = value;
  }
} catch {
  // 缺 .env.local 时回退到进程已有环境变量。
}

// 桩 env 闭包：白名单键之外的槽位从这里取。AGENT_CHAT_KEY 未单独配置时复用 SILICONFLOW_API_KEY，
// 避免在 .env.local 再抄一份密钥。仅本地集成桩使用，不进前端包、不部署。
const localEnv = (key: string): string | undefined => {
  if (key === 'AGENT_CHAT_KEY') {
    return process.env.AGENT_CHAT_KEY?.trim() || process.env.SILICONFLOW_API_KEY?.trim() || undefined;
  }
  return process.env[key]?.trim() || undefined;
};

const server = await startLocalServer(54329, undefined, { env: localEnv });
const { json, resources } = tetrahedron(), bytes = packGltf(json, resources);
const record = await assetRecord(owner, bytes, {
  name: '四面体 · 已校验联调 GLB', source: 'upload', license: { id: 'test-fixture' }, metadata: await validateModel(bytes),
});
await server.backend.upload(record.storagePath, bytes, 'model/gltf-binary');
await server.rpc(owner, 'assets.register', record);
const sample = scene();
sample.objects.push({ id: crypto.randomUUID(), materialId: 'asset', assetId: record.id, position: { x: 6, z: 5 }, rotation: 30,
  size: { width: 1.8, depth: 0.9, height: 0.75 }, color: '#ffffff', locked: false, notes: '私有备注，不应出现在分享数据中' });
await server.rpc(owner, 'projects.create', { studioId: studio, name: 'GLB 跨账号联调项目', scene: sample });
console.log('LOCAL TEST FIXTURE ONLY: real API + migrated PGlite; simulated Auth/Storage. Data resets on exit.');
console.log(`NEXT_PUBLIC_SUPABASE_URL=${server.url}\nNEXT_PUBLIC_SUPABASE_ANON_KEY=${testPublicKey}`);
console.log('Explicit test logins:', testAccounts.map(({ email, password }) => ({ email, password })));
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => { void server.close().then(() => process.exit()); });
