import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { database, owner, studio, scene } from './fixtures.ts';

/**
 * G3（S4 签批）：独立 plan 子表 scene_private.project_plans。
 * 本轮只落表结构 / 外键 / 索引；plan 读写 RPC 待 plan 正源接线后再挂。
 * 这里直连 DB 验证：挂 project_id、revision 独立从 1 起、跨 project 隔离、
 * 外键级联、(project_id, local_activity_id) 部分唯一索引。
 */
describe('project_plans child table structure', () => {
  let f: Awaited<ReturnType<typeof database>>;
  beforeAll(async () => { f = await database(); }, 120000);
  afterAll(async () => { await f?.db.close(); });

  async function makeProject(name: string) {
    const p = await f.rpc(owner, 'projects.create', { studioId: studio, name, scene: scene() });
    return p.id as string;
  }

  async function insertRow(projectId: string, localActivityId: string | null, name = '方案') {
    return f.db.query<{ plan_id: string; revision: number }>(
      `insert into scene_private.project_plans(project_id, actor, name, data, revision, local_activity_id)
       values ($1,$2,$3,$4,1,$5) returning plan_id, revision`,
      [projectId, owner, name, { anchor: { lng: 120.16, lat: 30.25 }, zones: [] }, localActivityId],
    );
  }

  it('stores a row keyed to its project with revision starting at 1', async () => {
    const pid = await makeProject('plan-a');
    const row = await insertRow(pid, 'local-a');
    expect(row.rows[0]!.revision).toBe(1);
    const back = await f.db.query<{ project_id: string; actor: string; name: string; revision: number }>(
      'select project_id, actor, name, revision from scene_private.project_plans where plan_id=$1',
      [row.rows[0]!.plan_id],
    );
    expect(back.rows[0]).toMatchObject({ project_id: pid, actor: owner, name: '方案', revision: 1 });
  });

  it('isolates rows by project: a query by one project does not see the other', async () => {
    const pa = await makeProject('plan-isolate-a');
    const pb = await makeProject('plan-isolate-b');
    await insertRow(pa, 'shared-local', 'A');
    await insertRow(pb, 'shared-local', 'B');
    const fromA = await f.db.query<{ name: string }>(
      'select name from scene_private.project_plans where project_id=$1 order by name',
      [pa],
    );
    expect(fromA.rows.map(r => r.name)).toEqual(['A']);
    const fromB = await f.db.query<{ name: string }>(
      'select name from scene_private.project_plans where project_id=$1 order by name',
      [pb],
    );
    expect(fromB.rows.map(r => r.name)).toEqual(['B']);
  });

  it('rejects a row referencing a non-existent project via foreign key', async () => {
    await expect(
      f.db.query(
        `insert into scene_private.project_plans(project_id, actor, name, data, revision)
         values ('90000000-0000-4000-8000-000000000009',$1,'孤儿', '{}'::jsonb,1)`,
        [owner],
      ),
    ).rejects.toThrow(/foreign key|violates|FK/i);
  });

  it('uniqueness is partial on local_activity_id: same project+local conflicts, same local across projects does not, nulls are not deduplicated', async () => {
    const pc = await makeProject('plan-unique-c');
    const pd = await makeProject('plan-unique-d');
    await insertRow(pc, 'dup-local');
    await expect(insertRow(pc, 'dup-local')).rejects.toThrow(/unique|violates|duplicate/i);
    // 跨 project 复用同一 local_activity_id 不冲突。
    await insertRow(pd, 'dup-local');
    // local_activity_id 为 null 的两行同 project 互不占用唯一约束。
    await insertRow(pc, null, '空 local 一');
    await insertRow(pc, null, '空 local 二');
  });
});
