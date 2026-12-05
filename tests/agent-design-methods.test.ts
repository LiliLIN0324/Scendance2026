import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { database, owner, studio, session, scene } from './fixtures.ts';
import { createApi } from '../supabase/functions/_shared/api.ts';
import { agentRunRequestSchema, agentRunSchema } from '../supabase/functions/_shared/agent-contract.ts';

/**
 * 方法层的端到端证据：本轮任务判定、正文按需加载、用户排除项进入同一份作用域。
 * 这里只验证「发给模型的请求」和「load_method 回执」，不冒充真实模型是否遵守。
 */
const env = (key: string) => ({ DEEPSEEK_API_KEY: 'fixture', TOKENDANCE_API_KEY: 'fixture', HY3_RETIRED: 'true' }[key]);
const tool = (name: string, args: unknown) => ({ id: crypto.randomUUID(), type: 'function', function: { name, arguments: JSON.stringify(args) } });
const completion = (calls: ReturnType<typeof tool>[]) => new Response(JSON.stringify({ choices: [{ finish_reason: 'tool_calls', message: { content: null, tool_calls: calls } }], usage: { total_tokens: 10 } }));

function observedPlan() {
  return {
    schemaVersion: 1,
    boundary: [{ x: 0, y: 0 }, { x: 60, y: 0 }, { x: 60, y: 40 }, { x: 0, y: 40 }],
    zones: [
      { id: '11111111-1111-4111-8111-111111111111', semantic: 'audience', name: '交流区', polygon: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }], notes: '' },
      { id: '22222222-2222-4222-8222-222222222222', semantic: 'stage', name: '舞台', polygon: [{ x: 20, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 10 }, { x: 20, y: 10 }], notes: '' },
      { id: '33333333-3333-4333-8333-333333333333', semantic: 'checkin', name: '签到区', polygon: [{ x: 40, y: 0 }, { x: 50, y: 0 }, { x: 50, y: 10 }, { x: 40, y: 10 }], notes: '' },
    ],
    facilities: [], routes: [], nodes: [], workers: [],
  };
}

const planObservation = {
  plan: observedPlan(),
  notice: '户外平面草稿为待核验快照；读取不代表已用于排布、容量核定或通过安全检查。',
};

describe('设计方法层（请求侧）', () => {
  let f: Awaited<ReturnType<typeof database>>;
  beforeAll(async () => { f = await database(); }, 30000);
  afterAll(async () => { await f.db.close(); });

  async function input(instruction: string, extra: Record<string, unknown> = {}) {
    const base = scene();
    const p = await f.rpc(owner, 'projects.create', { studioId: studio, name: 'Method test', scene: base });
    const lease = await f.rpc(owner, 'lease.acquire', { projectId: p.id, sessionId: session });
    return {
      projectId: p.id,
      ...agentRunRequestSchema.parse({
        requestId: crypto.randomUUID(), sessionId: session, generation: lease.generation, expectedRevision: 0,
        localRevision: 0, scene: base, selectedIds: [], instruction, executionMode: 'preview',
        context: { brief: '', acceptedDecisions: [], recentMessages: [], planObservation },
        ...extra,
      }),
    };
  }

  function send(api: ReturnType<typeof createApi>, i: Awaited<ReturnType<typeof input>>) {
    const { projectId, ...body } = i;
    return api(new Request(`https://api.test/projects/${projectId}/agent-runs`, {
      method: 'POST', headers: { authorization: `Bearer ${owner}`, 'content-type': 'application/json' }, body: JSON.stringify(body),
    }));
  }

  it('改项目名不加载方法正文，复杂方法不在首轮请求里', async () => {
    const i = await input('把项目名字改成「秋日分享会」');
    let payload = '';
    const fetcher = vi.fn(async (_url, init) => {
      payload = String(init?.body);
      return completion([tool('submit_candidates', { candidates: [{ title: '改名', explanation: '只改项目名。', commands: [] }] })]);
    });
    const result = agentRunSchema.parse(await (await send(createApi(f.backend, env, fetcher), i)).json());
    expect(result.state).toBe('complete');
    const first = JSON.parse(payload).messages[1].content as string;
    expect(first).toContain('"task":"rename"');
    expect(first).toContain('"methods":[]');
    expect(first).not.toContain('一、先把句子分成五栏');
  });

  it('只改交流区：本轮锁定 M07，作用域与保留项一起进请求', async () => {
    const i = await input('只改交流区，舞台和签到区别动，品牌蓝保留');
    let first = '';
    const fetcher = vi.fn(async (_url, init) => {
      const body = JSON.parse(String(init?.body));
      if (fetcher.mock.calls.length === 1) first = body.messages[1].content;
      return completion([tool('submit_candidates', { candidates: [{ title: '局部调整', explanation: '只动交流区。', commands: [] }] })]);
    });
    agentRunSchema.parse(await (await send(createApi(f.backend, env, fetcher), i)).json());
    const payload = JSON.parse(first);
    expect(payload.designMethods.task).toBe('local-edit');
    expect(payload.designMethods.methods.map((item: { id: string }) => item.id)).toContain('M07');
    expect(payload.designMethods.scope.zoneNames).toContain('交流区');
    expect(payload.designMethods.scope.preserved).toEqual(expect.arrayContaining(['舞台']));
    expect(payload.designMethods.versionStamp).toContain('M07@');
  });

  it('load_method 只回正文和边界，不把方法依赖变成工具授权', async () => {
    const i = await input('只改交流区，舞台别动');
    let toolResult: any = null;
    const fetcher = vi.fn(async (_url, init) => {
      if (fetcher.mock.calls.length === 1) return completion([tool('load_method', { id: 'M01' })]);
      const body = JSON.parse(String(init?.body));
      toolResult = JSON.parse(body.messages.filter((message: { role: string }) => message.role === 'tool').at(-1).content);
      return completion([tool('submit_candidates', { candidates: [{ title: '局部调整', explanation: '只动交流区。', commands: [] }] })]);
    });
    agentRunSchema.parse(await (await send(createApi(f.backend, env, fetcher), i)).json());
    expect(toolResult.ok).toBe(true);
    expect(toolResult.id).toBe('M01');
    expect(toolResult.body).toContain('人数的三种口径');
    expect(toolResult.notice).toContain('不等于授权');
    expect(toolResult).not.toHaveProperty('granted');
  });
});
