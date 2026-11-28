import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  SCOPE_MIGRATION_MARKER_PREFIX,
  SCOPE_READONLY_PREFIX,
  type KeyValueStorage,
} from './project-scope';
import { ensureSourceScopeMigrated, type StoredSource } from './source-storage';

const image = (id: string, scope: string): StoredSource => ({
  id, scope, name: '图纸', kind: 'floorplan', width: 10, height: 10,
  blob: new Blob(['image-bytes']),
});

function memoryStorage(initial: Record<string, string> = {}): KeyValueStorage & { map: Map<string, string> } {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    map,
    getItem: (key: string) => (map.has(key) ? (map.get(key) as string) : null),
    setItem: (key: string, value: string) => { map.set(key, value); },
    removeItem: (key: string) => { map.delete(key); },
  };
}

type FormKey = string | [string, string];

/** Emulates IDB's staged transaction, abort-on-request-error rollback and single open per session. */
function database(
  initialSources: StoredSource[],
  initialForms: [FormKey, unknown][],
  options: { failOnAdd?: boolean; failOpen?: boolean } = {},
) {
  let sources = new Map(initialSources.map(source => [source.id, structuredClone(source)]));
  let forms = new Map<FormKey, unknown>(initialForms.map(([key, value]) => [key, structuredClone(value)]));
  let openCount = 0;
  let writes = 0;
  let failAdd = options.failOnAdd ?? false;

  function transaction(_names: string[], _mode: string) {
    const stagedSources = structuredClone(sources);
    const stagedForms = structuredClone(forms);
    let pending = 0, aborted = false, complete = false;
    const tx = {
      error: null as Error | null,
      oncomplete: undefined as undefined | (() => void),
      onerror: undefined as undefined | (() => void),
      onabort: undefined as undefined | (() => void),
      abort() { if (aborted || complete) return; aborted = true; queueMicrotask(() => tx.onabort?.()); },
      objectStore(name: string) {
        return {
          index: () => ({
            getAll: (scope: string) => request(() => [...stagedSources.values()].filter(source => source.scope === scope)),
          }),
          get: (key: string) => request(() => (name === 'sources' ? stagedSources.get(key) : stagedForms.get(key))),
          getKey: (key: string) => request(() => ((name === 'sources' ? stagedSources : stagedForms).has(key) ? key : undefined)),
          add: (value: unknown, key?: string) => {
            const cloned = structuredClone(value);
            return request(() => {
              writes++;
              if (failAdd && writes === 2) throw new Error('模拟写入失败');
              if (name === 'sources') {
                const source = cloned as StoredSource;
                if (stagedSources.has(source.id)) throw new Error('编号冲突');
                stagedSources.set(source.id, source);
              } else {
                if (stagedForms.has(key!)) throw new Error('记录冲突');
                stagedForms.set(key!, cloned);
              }
            });
          },
        };
      },
    };
    function finish() {
      if (pending || aborted || complete) return;
      complete = true;
      sources = stagedSources;
      forms = stagedForms;
      tx.oncomplete?.();
    }
    function request(operation: () => unknown) {
      pending++;
      const req = { result: undefined as unknown, error: null as Error | null, onsuccess: undefined as undefined | (() => void) };
      queueMicrotask(() => {
        if (aborted) return;
        try { req.result = operation(); req.onsuccess?.(); }
        catch (error) { tx.error = error as Error; tx.abort(); }
        pending--; queueMicrotask(finish);
      });
      return req;
    }
    queueMicrotask(finish);
    return tx;
  }

  vi.stubGlobal('indexedDB', {
    open: () => {
      openCount++;
      const req = {
        result: { transaction, close: vi.fn() },
        onsuccess: undefined as undefined | (() => void),
        onerror: undefined as undefined | (() => void),
        error: null as Error | null,
      };
      if (options.failOpen) queueMicrotask(() => { req.error = new Error('本机资料存储无法打开。'); req.onerror?.(); });
      else queueMicrotask(() => req.onsuccess?.());
      return req;
    },
  });

  return {
    openCount: () => openCount,
    fail: (value: boolean) => { failAdd = value; },
    sources: () => [...sources.values()],
    form: (key: string) => forms.get(key),
    formEntries: () => [...forms.entries()],
  };
}

afterEach(() => vi.unstubAllGlobals());

describe('ensureSourceScopeMigrated', () => {
  it('① 同 id 信封：复制 source/form/brief，身份重铸且引用 remap，旧槽保留', async () => {
    const legacySource: StoredSource = {
      id: 'a', scope: 'local', name: '图纸', kind: 'floorplan', width: 10, height: 10,
      uploadedKind: 'photo', blob: new Blob(['image-bytes']),
    };
    const db = database([legacySource], [
      ['local', {
        projectId: 'p1',
        registration: { sourceId: 'a' },
        constraints: [{ sourceAssetId: 'a', note: 'x' }],
        jobId: 'old-job', requestKey: 'r',
      }],
      ['local:brief', { event: '活动' }],
      [['archive', 'x'], { preserved: true }],
    ]);
    const store = memoryStorage();

    const result = await ensureSourceScopeMigrated('p1', { storage: store });
    expect(result).toEqual({ status: 'migrated', copied: true });

    const targetSources = db.sources().filter(source => source.scope === 'p1');
    expect(targetSources).toHaveLength(1);
    const copied = targetSources[0];
    expect(copied.id).not.toBe('a');
    expect(copied.scope).toBe('p1');
    expect(copied.name).toBe('图纸');
    expect(copied.kind).toBe('floorplan');
    expect(copied.uploadedKind).toBe('photo');
    expect(copied.assetId).toBeUndefined();
    const copiedBytes = new Uint8Array(await copied.blob!.arrayBuffer());
    const legacyBytes = new Uint8Array(await legacySource.blob!.arrayBuffer());
    expect(copiedBytes).toEqual(legacyBytes);

    const targetForm = db.form('p1') as Record<string, unknown>;
    expect(targetForm.projectId).toBe('p1');
    expect(targetForm.registration).toEqual({ sourceId: copied.id });
    const targetConstraints = targetForm.constraints as Record<string, unknown>[];
    expect(targetConstraints[0].sourceAssetId).toBe(copied.id);
    expect(targetForm.jobId).toBeUndefined();
    expect(targetForm.requestKey).toBeUndefined();
    expect(db.form('p1:brief')).toEqual({ event: '活动' });

    // 旧槽原样保留、可读，不删除不覆盖。
    expect(db.sources().find(source => source.id === 'a')).toEqual(legacySource);
    expect((db.form('local') as Record<string, unknown>).jobId).toBe('old-job');
    // 复合键记录不纳入本迁移。
    const composite = db.formEntries().find(([key]) => Array.isArray(key));
    expect(composite?.[1]).toEqual({ preserved: true });

    expect(store.map.get(`${SCOPE_MIGRATION_MARKER_PREFIX}p1`)).toBe('local');
    expect(store.map.get(`${SCOPE_READONLY_PREFIX}local`)).toBe('1');
  });

  it('② marker 已在：二次调用 already-migrated，幂等不重复打开存储、不重复写', async () => {
    const db = database([image('a', 'local')], [['local', { projectId: 'p1' }], ['local:brief', { e: 1 }]]);
    const store = memoryStorage();

    const first = await ensureSourceScopeMigrated('p1', { storage: store });
    expect(first).toEqual({ status: 'migrated', copied: true });
    const opensAfterFirst = db.openCount();

    const second = await ensureSourceScopeMigrated('p1', { storage: store });
    expect(second).toEqual({ status: 'already-migrated', copied: false });
    expect(db.openCount()).toBe(opensAfterFirst);
    expect(db.sources().filter(source => source.scope === 'p1')).toHaveLength(1);
  });

  it('③ 目标槽已有数据：target-has-data，不覆盖不合并', async () => {
    const db = database([image('old', 'local'), image('fresh', 'p1')], [
      ['local', { projectId: 'p1' }],
      ['p1', { existing: true }],
    ]);
    const store = memoryStorage();

    const result = await ensureSourceScopeMigrated('p1', { storage: store });
    expect(result).toEqual({ status: 'target-has-data', copied: false });
    expect(db.form('p1')).toEqual({ existing: true });
    expect(db.sources().filter(source => source.scope === 'p1')).toHaveLength(1);
    expect(store.map.size).toBe(0);
  });

  it('④ 旧槽三无：no-legacy，不落 marker 不写新槽', async () => {
    const db = database([], []);
    const store = memoryStorage();

    const result = await ensureSourceScopeMigrated('p1', { storage: store });
    expect(result).toEqual({ status: 'no-legacy', copied: false });
    expect(db.sources()).toHaveLength(0);
    expect(store.map.size).toBe(0);
  });

  it('⑤ 信封 projectId 不等：different-id 隔离保留，不并入当前项目', async () => {
    const db = database([image('a', 'local')], [
      ['local', { projectId: 'other' }],
      ['local:brief', { e: 1 }],
    ]);
    const store = memoryStorage();

    const result = await ensureSourceScopeMigrated('p1', { storage: store });
    expect(result).toEqual({ status: 'different-id', copied: false });
    expect(db.sources().filter(source => source.scope === 'p1')).toHaveLength(0);
    expect(db.form('p1')).toBeUndefined();
    expect(store.map.size).toBe(0);
  });

  it('⑥a 旧表单无信封字段、归一不等：different-id 不猜归属', async () => {
    const db = database([image('a', 'local')], [['local', { note: 'no-project-id' }]]);
    const store = memoryStorage();

    const result = await ensureSourceScopeMigrated('p1', { storage: store });
    expect(result).toEqual({ status: 'different-id', copied: false });
    expect(db.sources().filter(source => source.scope === 'p1')).toHaveLength(0);
    expect(store.map.size).toBe(0);
  });

  it('⑥b 旧表单无信封字段、归一相等：按同槽迁移到目标', async () => {
    const legacy = '  local  ';
    const db = database([image('a', legacy)], [
      [legacy, { note: 'no-project-id' }],
      [`${legacy}:brief`, { e: 1 }],
    ]);
    const store = memoryStorage();

    const result = await ensureSourceScopeMigrated(null, { storage: store, legacyScope: legacy });
    expect(result).toEqual({ status: 'migrated', copied: true });
    expect(db.sources().filter(source => source.scope === 'local')).toHaveLength(1);
    expect(db.form('local')).toEqual({ note: 'no-project-id' });
    expect(db.form('local:brief')).toEqual({ e: 1 });
    expect(store.map.get(`${SCOPE_MIGRATION_MARKER_PREFIX}local`)).toBe(legacy);
  });

  it('⑦a 存储为 null：回落 unavailable，不抛异常', async () => {
    const result = await ensureSourceScopeMigrated('p1', { storage: null });
    expect(result).toEqual({ status: 'unavailable', copied: false });
  });

  it('⑦b IDB 打开异常：回落 unavailable，不落 marker', async () => {
    const db = database([image('a', 'local')], [['local', { projectId: 'p1' }]], { failOpen: true });
    const store = memoryStorage();

    const result = await ensureSourceScopeMigrated('p1', { storage: store });
    expect(result).toEqual({ status: 'unavailable', copied: false });
    expect(store.map.size).toBe(0);
    expect(db.sources().filter(source => source.scope === 'p1')).toHaveLength(0);
  });

  it('⑧ 事务中断回滚、不留 marker；解除故障后重试成功', async () => {
    const db = database([image('a', 'local')], [
      ['local', { projectId: 'p1', registration: { sourceId: 'a' } }],
      ['local:brief', { e: 1 }],
    ]);
    const store = memoryStorage();

    db.fail(true);
    const first = await ensureSourceScopeMigrated('p1', { storage: store });
    expect(first).toEqual({ status: 'unavailable', copied: false });
    expect(store.map.size).toBe(0);
    expect(db.sources().filter(source => source.scope === 'p1')).toHaveLength(0);
    expect(db.form('p1')).toBeUndefined();

    db.fail(false);
    const second = await ensureSourceScopeMigrated('p1', { storage: store });
    expect(second).toEqual({ status: 'migrated', copied: true });
    const copied = db.sources().find(source => source.scope === 'p1')!;
    expect((db.form('p1') as Record<string, unknown>).registration).toEqual({ sourceId: copied.id });
    expect(db.form('p1:brief')).toEqual({ e: 1 });
  });
});
