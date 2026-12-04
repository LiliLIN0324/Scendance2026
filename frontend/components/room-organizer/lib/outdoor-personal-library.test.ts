/**
 * 户外个人物料库护栏（2026-12-05 第十三批）。
 *
 * 为什么补：`outdoor-personal-library.ts` 零测试，而它守的是「候选列表可不可信」：
 * - 云端返回格式不对时必须抛「未替换成假候选」，不能拿空数组冒充「你没有物料」；
 * - 云端读不到且本机也没有时，必须说清「登录原账户 / 可本机导入，不上传不收费」，
 *   而不是静默返回空；
 * - 签名 URL 只用于取模型，**不进候选项**（否则会被写进 SitePlanData / localStorage）；
 * - 模型没 ready、尺寸不合法就不进候选，不给一个摆不上去的假尺寸；
 * - 中途被取消就整批返回空，不返回半截候选。
 *
 * 纯逻辑（名称收口、尺寸校验、检索）用真实现；aholo / GLB 缓存 / 生成模型注册表桩掉。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BackendSession } from '@/lib/backend-session';

const aholoAssets: unknown[] = [];
const importedGlbs: Array<{ key: string; name: string }> = [];
const glbStates = new Map<string, unknown>();
const registerGeneratedFacilityModel = vi.fn();
const ensureGlbAsset = vi.fn(async () => {});

vi.mock('./aholo-assets', () => ({
  listAholoAssets: () => aholoAssets,
  aholoAssetUrl: (asset: { url?: string }) => asset.url,
}));

vi.mock('../three/glb-assets', () => ({
  ensureGlbAsset: (...args: unknown[]) => ensureGlbAsset(...(args as [])),
  getGlbAssetState: (key: string) => glbStates.get(key) ?? { status: 'idle' },
  listImportedGlbAssets: () => importedGlbs,
}));

vi.mock('./facility-generated-models', () => ({
  registerGeneratedFacilityModel: (...args: unknown[]) => registerGeneratedFacilityModel(...(args as [])),
}));

type Library = typeof import('./outdoor-personal-library');

async function fresh(): Promise<Library> {
  vi.resetModules();
  return import('./outdoor-personal-library');
}

const size = { width: 1, depth: 1, height: 1 };

function controllerWith(assets: unknown[] | (() => Promise<unknown>)): BackendSession {
  return {
    businessRequest: async () => (typeof assets === 'function' ? assets() : assets),
    authorizeAsset: async (id: string) => ({ id, name: id, source: 'cloud', url: `https://signed.example/${id}?token=abc` }),
  } as unknown as BackendSession;
}

const cloudAsset = (id: string, name: string, over: Record<string, unknown> = {}) => ({
  id,
  name,
  format: 'glb',
  ...over,
});

function readyState(dimensions = size) {
  return { status: 'ready', dimensions };
}

beforeEach(() => {
  aholoAssets.length = 0;
  importedGlbs.length = 0;
  glbStates.clear();
  registerGeneratedFacilityModel.mockClear();
  ensureGlbAsset.mockClear();
  vi.stubGlobal('fetch', vi.fn());
});

describe('readOutdoorBuiltinLibrary', () => {
  const manifest = {
    assets: [
      { kind: 'icon', slug: 'folding-chair', name_zh: '折叠椅', name_en: 'Folding chair' },
      { kind: 'icon', slug: 'round-table', name_zh: '圆桌', name_en: 'Round table' },
    ],
  };

  it('跨多个 query 命中同一件只出现一次，字段按内置库口径映射', async () => {
    const lib = await fresh();
    (fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({ ok: true, json: async () => manifest });
    const items = await lib.readOutdoorBuiltinLibrary(['椅', '折叠椅']);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      name: '折叠椅',
      source: 'built-in',
      modelSlug: 'folding-chair',
      height: 2.5,
      available: true,
    });
    expect(items[0]!.id).toBeTruthy();
  });

  it('清单拉失败时抛状态码，不拿空清单冒充「库里没有」', async () => {
    const lib = await fresh();
    (fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({ ok: false, status: 500 });
    await expect(lib.readOutdoorBuiltinLibrary(['椅'])).rejects.toThrow('500');
  });

  it('成功后缓存清单：第二次不再打接口', async () => {
    const lib = await fresh();
    const fetchMock = fetch as unknown as ReturnType<typeof vi.fn>;
    fetchMock.mockResolvedValue({ ok: true, json: async () => manifest });
    await lib.readOutdoorBuiltinLibrary(['椅']);
    await lib.readOutdoorBuiltinLibrary(['桌']);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('拉失败不写缓存：下一次能重试成功', async () => {
    const lib = await fresh();
    const fetchMock = fetch as unknown as ReturnType<typeof vi.fn>;
    fetchMock
      .mockResolvedValueOnce({ ok: false, status: 503 })
      .mockResolvedValueOnce({ ok: true, json: async () => manifest });
    await expect(lib.readOutdoorBuiltinLibrary(['椅'])).rejects.toThrow('503');
    const items = await lib.readOutdoorBuiltinLibrary(['椅']);
    expect(items).toHaveLength(1);
  });

  it('没有 query 时返回空数组（仍然先把清单拉下来）', async () => {
    const lib = await fresh();
    (fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({ ok: true, json: async () => manifest });
    await expect(lib.readOutdoorBuiltinLibrary([])).resolves.toEqual([]);
  });
});

describe('readOutdoorPersonalLibrary', () => {
  const signal = () => new AbortController().signal;

  it('没有登录会话时只走本机来源，本机没有就是空数组，不抛云端提示', async () => {
    const lib = await fresh();
    await expect(lib.readOutdoorPersonalLibrary(null, 'p1', ['椅'], signal())).resolves.toEqual([]);
  });

  it('云端返回格式无法核对时抛错，不替换成假候选', async () => {
    const lib = await fresh();
    await expect(
      lib.readOutdoorPersonalLibrary(controllerWith({ nope: true } as unknown as unknown[]), 'p1', ['椅'], signal()),
    ).rejects.toThrow('我的物料库返回格式无法核对，未替换成假候选。');
  });

  it('云端读不到且本机也没有时说清可本机导入、不上传不收费', async () => {
    const lib = await fresh();
    await expect(
      lib.readOutdoorPersonalLibrary(controllerWith(() => Promise.reject(new Error('401'))), 'p1', ['椅'], signal()),
    ).rejects.toThrow('不上传不收费');
  });

  it('云端读不到但本机有可用资产时照常返回，不因云端失败整批拒绝', async () => {
    const lib = await fresh();
    importedGlbs.push({ key: 'local-1', name: '本地折叠椅' });
    glbStates.set('local-1', readyState());
    const items = await lib.readOutdoorPersonalLibrary(
      controllerWith(() => Promise.reject(new Error('401'))),
      'p1',
      ['折叠椅'],
      signal(),
    );
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ id: 'local-1', source: 'personal', modelSlug: 'generated:local-1' });
  });

  it('只取 glb 格式，且云端候选最多 20 条', async () => {
    const lib = await fresh();
    const assets = [
      ...Array.from({ length: 25 }, (_, index) => cloudAsset(`a${index}`, `折叠椅 ${index}`)),
      cloudAsset('png-1', '折叠椅 图片', { format: 'png' }),
    ];
    for (let index = 0; index < 25; index += 1) glbStates.set(`outdoor-library:a${index}`, readyState());
    const items = await lib.readOutdoorPersonalLibrary(controllerWith(assets), 'p1', ['折叠椅'], signal());
    expect(items).toHaveLength(20);
    expect(items.every((item) => item.id.startsWith('a'))).toBe(true);
  });

  it('名称匹配不分大小写，id 精确匹配也能命中', async () => {
    const lib = await fresh();
    const assets = [cloudAsset('a1', 'Folding Chair 户外椅'), cloudAsset('a2', '圆桌')];
    glbStates.set('outdoor-library:a1', readyState());
    glbStates.set('outdoor-library:a2', readyState());
    const byName = await lib.readOutdoorPersonalLibrary(controllerWith(assets), 'p1', ['folding'], signal());
    expect(byName.map((item) => item.id)).toEqual(['a1']);
    const byId = await lib.readOutdoorPersonalLibrary(controllerWith(assets), 'p1', ['a2'], signal());
    expect(byId.map((item) => item.id)).toEqual(['a2']);
  });

  it('整段提示词当名字存过的旧资产，进候选前收成短名', async () => {
    const lib = await fresh();
    const prompt = '户外折叠椅 1：铝合金折叠框架，藏青色厚棉布坐垫靠背，可折叠收纳';
    glbStates.set('outdoor-library:a1', readyState());
    const items = await lib.readOutdoorPersonalLibrary(
      controllerWith([cloudAsset('a1', prompt)]),
      'p1',
      ['折叠椅'],
      signal(),
    );
    expect(items).toHaveLength(1);
    expect(items[0]!.name).not.toBe(prompt);
    expect(items[0]!.name.length).toBeLessThanOrEqual(13);
  });

  it('模型没 ready 或没有尺寸就不进候选', async () => {
    const lib = await fresh();
    glbStates.set('outdoor-library:a1', { status: 'loading' });
    glbStates.set('outdoor-library:a2', { status: 'ready' });
    const items = await lib.readOutdoorPersonalLibrary(
      controllerWith([cloudAsset('a1', '折叠椅甲'), cloudAsset('a2', '折叠椅乙')]),
      'p1',
      ['折叠椅'],
      signal(),
    );
    expect(items).toEqual([]);
  });

  it('尺寸优先用资产自带尺寸，非法时回落模型实测尺寸', async () => {
    const lib = await fresh();
    glbStates.set('outdoor-library:a1', readyState({ width: 2, depth: 2, height: 2 }));
    glbStates.set('outdoor-library:a2', readyState({ width: 3, depth: 3, height: 3 }));
    const items = await lib.readOutdoorPersonalLibrary(
      controllerWith([
        cloudAsset('a1', '折叠椅甲', { metadata: { sourceSize: { width: 1.5, depth: 1.5, height: 1.5 } } }),
        cloudAsset('a2', '折叠椅乙', { metadata: { sourceSize: { width: -1, depth: 0, height: 0 } } }),
      ]),
      'p1',
      ['折叠椅'],
      signal(),
    );
    expect(items.map((item) => item.width)).toEqual([1.5, 3]);
  });

  it('候选项里不带签名 URL：签名地址只用于取模型，不进方案数据', async () => {
    const lib = await fresh();
    glbStates.set('outdoor-library:a1', readyState());
    const items = await lib.readOutdoorPersonalLibrary(
      controllerWith([cloudAsset('a1', '折叠椅')]),
      'p1',
      ['折叠椅'],
      signal(),
    );
    expect(items).toHaveLength(1);
    expect(Object.keys(items[0]!).sort()).toEqual(['available', 'depth', 'height', 'id', 'modelSlug', 'name', 'source', 'width']);
    expect(JSON.stringify(items)).not.toContain('signed.example');
  });

  it('注册生成模型时带 projectId 且只在本会话内有效', async () => {
    const lib = await fresh();
    glbStates.set('outdoor-library:a1', readyState());
    await lib.readOutdoorPersonalLibrary(controllerWith([cloudAsset('a1', '折叠椅')]), 'p1', ['折叠椅'], signal());
    expect(registerGeneratedFacilityModel).toHaveBeenCalledTimes(1);
    expect(registerGeneratedFacilityModel.mock.calls[0]![0]).toMatchObject({
      projectId: 'p1',
      slug: 'generated:library-a1',
      facilityId: 'library-a1',
      sessionOnly: true,
    });
  });

  it('中途被取消就整批返回空，不返回半截候选', async () => {
    const lib = await fresh();
    const controller = new AbortController();
    glbStates.set('outdoor-library:a1', readyState());
    const session = {
      businessRequest: async () => [cloudAsset('a1', '折叠椅'), cloudAsset('a2', '折叠椅')],
      authorizeAsset: async (id: string) => {
        controller.abort();
        return { id, name: id, source: 'cloud', url: `https://signed.example/${id}` };
      },
    } as unknown as BackendSession;
    await expect(lib.readOutdoorPersonalLibrary(session, 'p1', ['折叠椅'], controller.signal)).resolves.toEqual([]);
    expect(registerGeneratedFacilityModel).not.toHaveBeenCalled();
  });
});
