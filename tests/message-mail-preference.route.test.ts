/**
 * 用真实迁移 + 真实路由过一遍「私信邮件提醒」的读写（2026-11-29 用户要求验收）。
 *
 * 口径：
 *  - 数据库：根测试的本地 PGlite（`tests/fixtures.ts` 按文件名顺序执行
 *    supabase/migrations/*.sql），所以 20261129150000_message_mail_preference.sql
 *    在这里是真被执行的，不是被假定存在。
 *  - 接口：createApi 的真实处理器 + 一个真实监听 127.0.0.1 的 http 服务，
 *    用 fetch 发 GET/PATCH，不直接调 RPC 冒充。
 *  - 只碰本地库；不连、不改云端项目。
 */
import { createServer, type Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApi } from '../supabase/functions/_shared/api.ts';
import { database, owner } from './fixtures.ts';

const env = () => undefined;
let handle: Awaited<ReturnType<typeof database>>;
const servers: Server[] = [];

/** 把真实处理器挂到一个真端口上，返回 base url。 */
async function serve(api: (request: Request) => Promise<Response>): Promise<string> {
  const server = createServer((request, response) => {
    void (async () => {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk as Buffer);
      const body = chunks.length ? Buffer.concat(chunks) : undefined;
      const answer = await api(new Request(`http://127.0.0.1${request.url ?? '/'}`, {
        method: request.method,
        headers: request.headers as Record<string, string>,
        ...(body ? { body } : {}),
      }));
      response.writeHead(answer.status, Object.fromEntries(answer.headers));
      response.end(Buffer.from(await answer.arrayBuffer()));
    })();
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  servers.push(server);
  const address = server.address();
  const port = address && typeof address === 'object' ? address.port : 0;
  return `http://127.0.0.1:${port}`;
}

beforeAll(async () => {
  // PGlite 未编译 pg_trgm，place_shapes 的 trigram 索引建不了（与私信链路无关）；
  // 按 pay-subscription.test.ts 的既有先例排除那一份，其余迁移（含本功能）照常执行。
  handle = await database(undefined, { excludeMigrations: ['20261112191350_create_place_shapes_hangzhou.sql'] });
}, 120_000);

afterAll(async () => {
  for (const server of servers) await new Promise<void>(resolve => server.close(() => resolve()));
  await handle.db.close();
});

describe('message mail preference over http', () => {
  it('still answers 503 when the deployment is missing the new RPC', async () => {
    // 迁移未部署时的形状：Backend 上没有 mailPreference。
    const base = await serve(createApi({ ...handle.backend, mailPreference: undefined }, env));
    const response = await fetch(`${base}/message-mail-preference`, { headers: { authorization: `Bearer ${owner}` } });
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ error: { code: 'SERVICE_NOT_CONFIGURED' } });
  });

  it('returns 200 with the default (on) once the migration is applied', async () => {
    const base = await serve(createApi(handle.backend, env));
    const response = await fetch(`${base}/message-mail-preference`, { headers: { authorization: `Bearer ${owner}` } });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ enabled: true });
  });

  it('persists an opt-out and reads it back', async () => {
    const base = await serve(createApi(handle.backend, env));
    const patch = await fetch(`${base}/message-mail-preference`, {
      method: 'PATCH',
      headers: { authorization: `Bearer ${owner}`, 'content-type': 'application/json' },
      body: JSON.stringify({ enabled: false }),
    });
    expect(patch.status).toBe(200);
    expect(await patch.json()).toEqual({ enabled: false });

    const read = await fetch(`${base}/message-mail-preference`, { headers: { authorization: `Bearer ${owner}` } });
    expect(await read.json()).toEqual({ enabled: false });
  });

  it('rejects a body that is not a boolean, and an anonymous caller', async () => {
    const base = await serve(createApi(handle.backend, env));
    const bad = await fetch(`${base}/message-mail-preference`, {
      method: 'PATCH',
      headers: { authorization: `Bearer ${owner}`, 'content-type': 'application/json' },
      body: JSON.stringify({ enabled: 'maybe' }),
    });
    expect(bad.status).toBe(400);

    const anonymous = await fetch(`${base}/message-mail-preference`);
    expect(anonymous.status).toBe(401);
  });
});
