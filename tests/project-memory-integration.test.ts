/**
 * 跨会话偏好：第一次运行明确说「记住」，第二次运行（新 session、新 requestId）
 * 必须能在模型请求里看到这条偏好；开关关闭时则完全不可见。
 *
 * 这里走真实 HTTP → createApi → agent-runner → PGlite RPC 全链路，
 * 不 mock 记忆层，避免「单元测试绿、接线没接上」。
 */
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { database, owner, editor, outsider, studio, scene } from './fixtures.ts';
import { createApi } from '../supabase/functions/_shared/api.ts';
import { agentRunRequestSchema, agentRunSchema } from '../supabase/functions/_shared/agent-contract.ts';
import { ApiError } from '../supabase/functions/_shared/domain.ts';

const baseEnv = (key: string) => ({
  DEEPSEEK_API_KEY: 'fixture',
  TOKENDANCE_API_KEY: 'fixture',
  HY3_RETIRED: 'true',
}[key]);

const memoryEnv = (key: string) => key === 'AGENT_PROJECT_MEMORY' ? '1' : baseEnv(key);

const tool = (name: string, args: unknown, id: string = crypto.randomUUID()) => ({
  id,
  type: 'function',
  function: { name, arguments: JSON.stringify(args) },
});

const completion = (calls: ReturnType<typeof tool>[]) => new Response(JSON.stringify({
  choices: [{ finish_reason: 'tool_calls', message: { content: null, tool_calls: calls } }],
  usage: { total_tokens: 10 },
}));

const submit = () => completion([tool('submit_candidates', {
  candidates: [{ title: '已记录', explanation: '本次不改变场景。', commands: [] }],
})]);

describe('项目记忆跨会话生效', () => {
  let f: Awaited<ReturnType<typeof database>>;
  beforeAll(async () => {
    f = await database();
    // 生产迁移仍是审阅稿（AGENTS.md §八）；测试直接执行它，验证真实 SQL 而不伪造 schema。
    await f.db.exec(readFileSync(
      new URL('../docs/contracts/2026-12-05-project-memory-migration-review.sql', import.meta.url),
      'utf8',
    ));
  }, 30000);
  afterAll(async () => { await f.db.close(); });

  async function newProject() {
    const project = await f.rpc(owner, 'projects.create', { studioId: studio, name: 'Memory test', scene: scene() });
    return project.id as string;
  }

  async function requestBody(projectId: string, sessionId: string, instruction: string) {
    const lease = await f.rpc(owner, 'lease.acquire', { projectId, sessionId });
    return agentRunRequestSchema.parse({
      requestId: crypto.randomUUID(),
      sessionId,
      generation: lease.generation,
      expectedRevision: 0,
      localRevision: 0,
      scene: scene(),
      selectedIds: [],
      instruction,
      executionMode: 'preview',
    });
  }

  function send(api: ReturnType<typeof createApi>, projectId: string, body: unknown) {
    return api(new Request(`https://api.test/projects/${projectId}/agent-runs`, {
      method: 'POST',
      headers: { authorization: `Bearer ${owner}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }));
  }

  const memory = () => f.backend.memory!;

  it('第一次明确要求记住，第二次新会话请求里带上这条偏好', async () => {
    const projectId = await newProject();
    const sessionA = crypto.randomUUID();
    const firstBody = await requestBody(projectId, sessionA, '请记住：入口要留 3 米。');
    const firstFetcher = vi.fn(async () => firstFetcher.mock.calls.length === 1
      ? completion([tool('remember', { fact: '入口要留 3 米' })])
      : submit());
    const first = agentRunSchema.parse(await (await send(
      createApi(f.backend, memoryEnv, firstFetcher), projectId, firstBody,
    )).json());
    expect(first.state).toBe('complete');
    expect(firstFetcher).toHaveBeenCalledTimes(2);

    const stored = await memory()(owner, 'get', { projectId });
    expect(stored.project).toHaveLength(1);
    expect(stored.project[0].text).toBe('入口要留 3 米');
    expect(stored.project[0].source).toBe('user');

    // 第一次运行结束后释放租约，第二次才能以新 session 进入同一项目。
    await f.rpc(owner, 'lease.release', { projectId, sessionId: sessionA, generation: firstBody.generation });

    const secondBody = await requestBody(projectId, crypto.randomUUID(), '按上次说的入口距离摆签到台。');
    let sent: any;
    const secondFetcher = vi.fn(async (_url, init) => {
      sent = JSON.parse(String(init?.body));
      return submit();
    });
    const second = agentRunSchema.parse(await (await send(
      createApi(f.backend, memoryEnv, secondFetcher), projectId, secondBody,
    )).json());
    expect(second.state).toBe('complete');

    const prompt = JSON.stringify(sent.messages);
    expect(prompt).toContain('入口要留 3 米');
    expect(prompt).toContain('以本次指令为准');
    expect(sent.tools.map((entry: any) => entry.function.name)).toContain('remember');
    // 客户端自带的 memory 不能覆盖服务端记忆：请求体里没有这个字段。
    expect(secondBody).not.toHaveProperty('context.memory');
  });

  it('开关关闭时，库里已有偏好也不进模型请求、不发 remember', async () => {
    const projectId = await newProject();
    await memory()(owner, 'put', { projectId, additions: [{ text: '椅子之间留 1.2 米' }] });

    let sent: any;
    const fetcher = vi.fn(async (_url, init) => {
      sent = JSON.parse(String(init?.body));
      return submit();
    });
    const body = await requestBody(projectId, crypto.randomUUID(), '随便摆两把椅子。');
    const run = agentRunSchema.parse(await (await send(
      createApi(f.backend, baseEnv, fetcher), projectId, body,
    )).json());
    expect(run.state).toBe('complete');
    expect(JSON.stringify(sent.messages)).not.toContain('椅子之间留 1.2 米');
    expect(sent.tools.map((entry: any) => entry.function.name)).not.toContain('remember');
  });

  it('外部成员读不到项目记忆；editor 可以追加', async () => {
    const projectId = await newProject();
    await expect(memory()(outsider, 'get', { projectId }))
      .rejects.toMatchObject({ code: 'PROJECT_NOT_FOUND' });

    const written = await memory()(editor, 'put', { projectId, additions: [{ text: '主通道保持 1.5 米' }] });
    expect(written.project.map((fact: { text: string }) => fact.text)).toContain('主通道保持 1.5 米');
    await expect(memory()(outsider, 'put', { projectId, additions: [{ text: '越权写入' }] }))
      .rejects.toMatchObject({ code: 'PROJECT_NOT_FOUND' });
    // 越权写入没有留下任何痕迹。
    const read = await memory()(owner, 'get', { projectId });
    expect(read.project.map((fact: { text: string }) => fact.text)).not.toContain('越权写入');
  });

  it('超过条数上限时整批拒绝，不静默截断', async () => {
    const projectId = await newProject();
    const additions = Array.from({ length: 21 }, (_, index) => ({ text: `偏好 ${index + 1}` }));
    await expect(memory()(owner, 'put', { projectId, additions }))
      .rejects.toMatchObject({ code: 'MEMORY_LIMIT' });
    expect((await memory()(owner, 'get', { projectId })).project).toEqual([]);
  });

  it('同一条偏好重复写入只保留一条', async () => {
    const projectId = await newProject();
    await memory()(owner, 'put', { projectId, additions: [{ text: '入口要留 3 米' }] });
    const twice = await memory()(owner, 'put', {
      projectId,
      additions: [{ text: ' 入口要留   3 米 ' }, { text: '入口要留 3 米' }],
    });
    expect(twice.project).toHaveLength(1);
    expect(twice.project[0].text).toBe('入口要留 3 米');
  });

  it('未经许可的 actor 不能借 RPC 伪造身份', async () => {
    const projectId = await newProject();
    await expect(memory()(null, 'get', { projectId }))
      .rejects.toBeInstanceOf(ApiError);
  });
});
