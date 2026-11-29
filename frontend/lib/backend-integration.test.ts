/// <reference path="../../supabase/functions/_shared/vendor.d.ts" />
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createSceneClient } from '../../client/scene-client';
import { assetRecord } from '../../supabase/functions/_shared/assets';
import { packGltf } from '../../supabase/functions/_shared/models';
import { owner, editor, studio, scene, chair } from '../../tests/fixtures';
import { startLocalServer, testAccounts, testPublicKey } from '../../tests/local-server';
import { tetrahedron } from '../../tests/model-fixture';
import { backendSceneToLayout, layoutToBackendScene } from '../components/room-organizer/lib/backend-adapter';
import { INITIAL_LAYOUT } from '../components/room-organizer/lib/initial-layout';
import { makeItem } from '../components/room-organizer/lib/__testfixtures__/fixtures';
import { parseStoredLayout } from '../components/room-organizer/lib/schema';
import { clearGlbAssetCache, ensureGlbAsset, getGlbAssetState } from '../components/room-organizer/three/glb-assets';
import { BackendSession, getBackendConfig } from './backend-session';

describe('frontend session → HTTP API → migrated PostgreSQL', () => {
  let server: Awaited<ReturnType<typeof startLocalServer>>;
  const controllers: BackendSession[] = [];
  beforeAll(async () => { server = await startLocalServer(); }, 30_000);
  afterEach(() => { for (const c of controllers.splice(0)) c.dispose(); clearGlbAssetCache(); vi.restoreAllMocks(); });
  afterAll(async () => { await server?.close(); });
  function controller() {
    const c = new BackendSession(getBackendConfig({ url: server.url, anonKey: testPublicKey }));
    controllers.push(c);
    return c;
  }
  async function login(index = 0) {
    const c = controller(), account = testAccounts[index]!;
    await c.signIn(account.email, account.password);
    return c;
  }
  // The node test adapter uses one in-memory cookie jar for the whole process.
  // Pin the session to simulate separate browsers while still using real HTTP,
  // real login and real migrated PostgreSQL for all subsequent operations.
  async function isolatedLogin(index = 0) {
    const c = await login(index);
    const auth = (c as unknown as { supabase: { auth: { getSession: () => Promise<unknown> } } }).supabase.auth;
    const session = await auth.getSession();
    vi.spyOn(auth, 'getSession').mockResolvedValue(session);
    return c;
  }
  async function rawClient(index = 0) {
    const account = testAccounts[index]!;
    const auth = await fetch(`${server.url}/auth/v1/token?grant_type=password`, {
      method: 'POST', headers: { apikey: testPublicKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: account.email, password: account.password }),
    }).then(r => r.json());
    return createSceneClient(`${server.url}/functions/v1/scene-api`, async () => auth.access_token);
  }

  it('round-trips actual editor coordinates and rotation through save and a new login', async () => {
    const a = await login();
    expect(await a.listStudios()).toEqual([expect.objectContaining({ id: studio, role: 'owner' })]);
    // 2026-11-11 起首屏为空，联调需要一个真实物件来改坐标。
    const seeded = { ...INITIAL_LAYOUT, floors: [{ ...INITIAL_LAYOUT.floors[0]!,
      items: [makeItem({ id: 'e1000000-0000-4000-8000-000000000001', name: '联调椅子' })] }] };
    const initial = layoutToBackendScene(structuredClone(seeded));
    const p = await a.createProject(studio, '前后端联调', initial);
    expect(p.revision).toBe(0);
    const acquired = await a.acquireLease(p.id);
    const layout = backendSceneToLayout(acquired.scene, { projectId: p.id, name: p.name });
    const object = layout.floors[0]!.items[0]!;
    object.position = { x: 2.5, z: 1 };
    object.rotation = -Math.PI / 6;
    object.width = 1.8; object.depth = 0.9; object.height = 0.75;
    object.locked = true;
    const submitted = layoutToBackendScene(layout);
    const saved = await a.saveScene(submitted);
    expect(saved.revision).toBe(1);
    expect(saved.scene.objects[0]).toMatchObject({ position: { x: 7.5, z: 5 }, locked: true });
    expect(saved.scene.objects[0]!.rotation).toBeCloseTo(30, 10);
    await a.renewLease();
    await a.signOut();
    const reopened = await (await login()).getProject(p.id);
    expect(layoutToBackendScene(backendSceneToLayout(reopened.scene))).toEqual(submitted);
    expect(reopened.revision).toBe(1);
  });

  it('refuses an ordinary cloud save containing original notes and retains the local draft',async()=>{
    const a=await login(),p=await a.createProject(studio,'备注待核对',scene());await a.acquireLease(p.id);
    const draft=scene();draft.objects.push(chair('联调私有备注'));
    await expect(a.saveScene(draft)).rejects.toMatchObject({code:'ORIGINAL_SCENE_REVIEW_REQUIRED'});
    expect(a.getSnapshot()).toMatchObject({draft,dirty:true,writeBlocked:true,revision:0});
    expect((await server.rpc(owner,'projects.get',{projectId:p.id})).scene).toEqual(scene());
  });

  it('enforces two-account and duplicate-tab leases, then hands off the saved scene', async () => {
    const a = await isolatedLogin(), b = await isolatedLogin(1), duplicate = await isolatedLogin();
    const p = await a.createProject(studio, '交接验证', scene());
    await a.acquireLease(p.id);
    await b.getProject(p.id);
    await duplicate.getProject(p.id);
    await expect(b.acquireLease(p.id)).rejects.toMatchObject({ code: 'LEASE_BUSY' });
    await expect(duplicate.acquireLease(p.id)).rejects.toMatchObject({ code: 'LEASE_BUSY' });
    const draft = scene(); draft.objects.push(chair());
    await a.saveScene(draft);
    await a.releaseLease();
    const lease = await b.acquireLease(p.id);
    expect(lease.scene).toEqual(draft);
    const next = { ...lease.scene, lighting: 'warm' as const };
    expect((await b.saveScene(next)).revision).toBe(2);
    await b.releaseLease();
    expect((await a.getProject(p.id)).scene).toEqual(next);
  });

  it('preserves the local draft when the real database rejects a stale revision', async () => {
    const a = await login(), p = await a.createProject(studio, '版本冲突', scene());
    const lease = await a.acquireLease(p.id);
    await server.rpc(owner, 'scene.save', { projectId: p.id, sessionId: lease.sessionId, generation: lease.generation, expectedRevision: 0, scene: scene() });
    const draft = { ...scene(), lighting: 'cool' as const };
    await expect(a.saveScene(draft)).rejects.toMatchObject({ code: 'REVISION_CONFLICT' });
    expect(a.getSnapshot()).toMatchObject({ revision: 0, draft, dirty: true, writeBlocked: true });
    await expect(a.saveScene(draft)).rejects.toMatchObject({ code: 'CLOUD_WRITE_BLOCKED' });
  });

  it('fences an expired editor after a second account takes over', async () => {
    const a = await isolatedLogin(), b = await isolatedLogin(1), p = await a.createProject(studio, '过期交接', scene());
    const first = await a.acquireLease(p.id);
    await server.db.query("update scene_private.projects set lease_expires=now()-interval '1 second' where id=$1", [p.id]);
    const second = await b.acquireLease(p.id);
    expect(second.generation).toBeGreaterThan(first.generation);
    const draft = { ...scene(), camera: 'top' as const };
    await expect(a.saveScene(draft)).rejects.toMatchObject({ code: 'LEASE_LOST' });
    expect(a.getSnapshot()).toMatchObject({ draft, dirty: true, writeBlocked: true });
    await b.releaseLease();
  });

  it('rejects a stale account snapshot after another login replaces the shared cookie', async () => {
    const a = await login();
    const b = await login(1);
    await expect(a.listStudios()).rejects.toMatchObject({ code: 'SESSION_CHANGED' });
    expect(a.getSnapshot().user?.id).toBe(owner);
    expect((await b.listStudios()).some(item => item.id === studio)).toBe(true);
  });

  it('authorizes a referenced GLB for a teammate and keeps loading URLs out of persisted scenes', async () => {
    const { json, resources } = tetrahedron(), bytes = packGltf(json, resources);
    const record = await assetRecord(owner, bytes, { name: '联调四面体', source: 'upload', license: { id: 'test' }, metadata: {} });
    await server.backend.upload(record.storagePath, bytes, 'model/gltf-binary');
    await server.rpc(owner, 'assets.register', record);
    const source = scene();
    source.objects.push({ ...chair(), materialId: 'asset', assetId: record.id });
    const a = await login(), p = await a.createProject(studio, '共享资产', source);
    const b = await login(1), loaded = await b.getProject(p.id);
    const assets = await b.authorizeAssets(loaded.scene);
    const url = assets.assetUrls[record.id]!;
    expect(new Uint8Array(await (await fetch(url)).arrayBuffer())).toEqual(bytes);
    await ensureGlbAsset(record.id, url);
    expect(getGlbAssetState(record.id).status).toBe('ready');
    const layout = backendSceneToLayout(loaded.scene, assets);
    expect(layout.floors[0]!.items[0]!.glbUrl).toBe(url);
    const restored = parseStoredLayout(JSON.parse(JSON.stringify(layout)));
    expect(restored?.floors[0]?.items[0]?.glbUrl).toBe(url);
    expect(layoutToBackendScene(layout)).toEqual(source);
    const denied = await login(2);
    await expect(denied.authorizeAssets(source)).rejects.toMatchObject({ code: 'ASSET_NOT_FOUND' });
    const link = [...server.links.values()].find(link => link.path === record.storagePath)!;
    link.until = Date.now() - 1;
    expect((await fetch(url)).status).toBe(404);
  });

  it('adds a registered library model from another studio and restores it after saving and logging in again', async () => {
    const { json, resources } = tetrahedron(), bytes = packGltf(json, resources);
    const modelId = 'integration-library-chair';
    const record = await assetRecord(owner, bytes, { name: '公共模型联调', source: 'upload', sourceId: modelId,
      sourceUrl: `https://3dassets.dev/assets/${modelId}`, license: { id: 'CC0-1.0' }, metadata: { catalog: 'scendance-v041' } });
    await server.backend.upload(record.storagePath, bytes, 'model/gltf-binary');
    await server.db.transaction(async tx => {
      await tx.exec('set local role service_role');
      await tx.query('select public.register_library_asset($1,$2,$3::jsonb)', [owner, modelId, JSON.stringify(record)]);
    });
    const otherStudio = crypto.randomUUID();
    await server.db.query('insert into scene_private.studios(id,name) values($1,$2)', [otherStudio, 'Independent studio']);
    await server.db.query("insert into scene_private.members(studio_id,user_id,role,display_name) values($1,$2,'owner','Other owner')", [otherStudio, editor]);
    const a = await login(1);
    const authorized = await a.authorizeAsset(record.id);
    expect(new Uint8Array(await (await fetch(authorized.url)).arrayBuffer())).toEqual(bytes);
    await ensureGlbAsset(record.id, authorized.url);
    expect(getGlbAssetState(record.id).status).toBe('ready');
    const project = await a.createProject(otherStudio, '公共模型保存', scene());
    await a.acquireLease(project.id);
    const draft = scene();
    draft.objects.push({ ...chair(), materialId: 'asset', assetId: record.id });
    const layout = backendSceneToLayout(draft, { assetUrls: { [record.id]: authorized.url }, assetNames: { [record.id]: authorized.name } });
    const saved = await a.saveScene(layoutToBackendScene(layout));
    expect(saved.revision).toBe(1);
    expect(JSON.stringify(saved.scene)).not.toContain('/test-storage/');
    await a.releaseLease();
    await a.signOut();
    const b = await login(1), reopened = await b.getProject(project.id);
    const assets = await b.authorizeAssets(reopened.scene);
    expect(assets.assetUrls[record.id]).not.toBe(authorized.url);
    expect(layoutToBackendScene(backendSceneToLayout(reopened.scene, assets))).toEqual(draft);
  });

  it('publishes an immutable anonymous snapshot, strips private notes, and revokes it', async () => {
    const a = await login(), source = scene(); source.objects.push(chair());
    const p = await a.createProject(studio, '分享联调', source), client = await rawClient();
    const share = await client.request<{ token: string; shareId: string }>(`/projects/${p.id}/publish`, 'POST', { expectedRevision: 0 });
    await a.acquireLease(p.id);
    await a.saveScene(scene());
    const anonymous = createSceneClient(`${server.url}/functions/v1/scene-api`, async () => null);
    const read = await anonymous.readShare(share.token) as { scene: { objects: unknown[] } };
    expect(read.scene.objects).toHaveLength(1);
    expect(JSON.stringify(read)).not.toContain('绝不能公开的内部备注');
    // Existing projects can contain private text even though new ordinary writes are blocked.
    const old=scene();old.objects.push(chair('绝不能公开的内部备注'));
    const legacy=await server.rpc(owner,'projects.create',{studioId:studio,name:'旧版私有备注',scene:old});
    const legacyShare=await client.request<{token:string}>(`/projects/${legacy.id}/publish`,'POST',{expectedRevision:0});
    expect(JSON.stringify(await anonymous.readShare(legacyShare.token))).not.toContain('绝不能公开的内部备注');
    await client.request(`/projects/${p.id}/shares/${share.shareId}`, 'DELETE');
    await expect(anonymous.readShare(share.token)).rejects.toMatchObject({ code: 'SHARE_NOT_FOUND' });
    await a.releaseLease();
  });

  it('rejects wrong credentials and outsiders; does not silently enable paid generation', async () => {
    const a = controller();
    await expect(a.signIn(testAccounts[0]!.email, 'wrong')).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
    expect(a.getSnapshot().user).toBeNull();
    const outside = await login(2);
    expect(await outside.listStudios()).toEqual([]);
    await expect(outside.createProject(studio, '越权', scene())).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const client = await rawClient();
    await expect(client.request('/jobs', 'POST', { requestId: crypto.randomUUID(), prompt: '桌子' })).rejects.toMatchObject({ status: 503 });
    expect((await server.db.query('select * from scene_private.generation_jobs')).rows).toHaveLength(0);
    expect((await server.rpc(editor, 'projects.list')).length).toBeGreaterThan(0);
  });

  it('accepts the configured browser preflight and rejects another Origin', async () => {
    const url = `${server.url}/functions/v1/scene-api/projects`;
    const preflight = await fetch(url, { method: 'OPTIONS', headers: { Origin: 'http://127.0.0.1:3018', 'Access-Control-Request-Method': 'PUT', 'Access-Control-Request-Headers': 'authorization,content-type' } });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('access-control-allow-origin')).toBe('http://127.0.0.1:3018');
    const denied = await fetch(url, { headers: { Origin: 'https://untrusted.example' } });
    expect(denied.status).toBe(403);
    expect(denied.headers.get('access-control-allow-origin')).toBeNull();
  });
});


describe('AI assistant → HTTP API → migrated PostgreSQL', () => {
  it('previews without saving, applies once, and restores the applied scene in a new session', async () => {
    let calls = 0;
    const aiFetcher: typeof fetch = async () => {
      calls++;
      return Response.json({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({
        explanation: '四人读书沙龙，背景板与签到台。', template: 'salon', attendees: 4, palette: ['#c4a582'],
      }) } }] });
    };
    const server = await startLocalServer(0, aiFetcher);
    const a = new BackendSession(getBackendConfig({ url: server.url, anonKey: testPublicKey }));
    const b = new BackendSession(getBackendConfig({ url: server.url, anonKey: testPublicKey }));
    try {
      await a.signIn(testAccounts[0]!.email, testAccounts[0]!.password);
      const empty = { ...scene(), objects: [] };
      const project = await a.createProject(studio, 'AI 确认闭环', empty);
      await a.acquireLease(project.id);
      const proposal = await a.requestProposal({ mode: 'layout', prompt: '安排四人读书沙龙', scene: empty });
      expect(calls).toBe(1);
      expect(proposal.candidate.objects).toHaveLength(6);
      expect(a.getSnapshot().project?.scene.objects).toHaveLength(0);
      expect(a.getSnapshot().revision).toBe(0);
      const applied = await a.applySceneProposal(proposal, a.getSnapshot().draft!);
      expect(applied.revision).toBe(1);
      expect(applied.previousScene.objects).toHaveLength(0);
      expect(a.getSnapshot().draft).toEqual(proposal.candidate);
      await expect(a.applySceneProposal(proposal, a.getSnapshot().draft!)).rejects.toMatchObject({ code: 'STALE_PROPOSAL' });
      await a.releaseLease();
      await b.signIn(testAccounts[1]!.email, testAccounts[1]!.password);
      const reopened = await b.getProject(project.id);
      expect(reopened.scene).toEqual(proposal.candidate);
      expect(reopened.revision).toBe(1);
    } finally { a.dispose(); b.dispose(); await server.close(); }
  }, 30_000);
});
