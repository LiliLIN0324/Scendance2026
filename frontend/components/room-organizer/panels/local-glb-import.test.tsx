// @vitest-environment jsdom
/**
 * 本机 GLB 导入入口护栏（2026-12-05 第二十六批）。
 *
 * 为什么补：这条入口同时是桌面拖拽与手机点选的唯一本机模型来源，坏掉的表现都是「点了没反应」
 * 或「提示跟真实原因不符」：
 * ① 校验拒绝（不是 .glb / 空文件 / 超 10 MB）必须给出能照着改的一句话，且不能进解析；
 * ② 导入成功必须立刻把模型作为 `local_sample` 落画布，并说清「只在本机本次编辑有效」；
 * ③ 一次拖进多个文件仍按第一个文件继续，且「一次只导入一个」的提醒单独一行、不会被导入结果覆盖（第三十二批修）；
 * ④ 重命名的三条出口（回车 / 失焦 / Esc）不能互相打架——Esc 取消后失焦不能再提交一次。
 *
 * `../three/glb-assets`（three 解析 + 会话缓存）换桩；`../lib/glb-import` 的校验与文案用生产实现。
 */
import { fireEvent, render, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { importBrief, importDisplayName, NOT_GLB_MESSAGE, EMPTY_GLB_MESSAGE, TOO_LARGE_GLB_MESSAGE, type ImportBriefInput } from '../lib/glb-import';

const assets = vi.hoisted(() => ({
  imported: [] as Array<{ key: string; name: string; width: number; depth: number; height: number; unit: string; upAxis: string }>,
  importLocalGlb: vi.fn(),
  renameImportedGlbAsset: vi.fn(),
  createGlbCatalogItem: vi.fn(),
  revision: 0,
}));

vi.mock('../three/glb-assets', () => ({
  importLocalGlb: (...args: unknown[]) => assets.importLocalGlb(...args),
  listImportedGlbAssets: () => assets.imported,
  renameImportedGlbAsset: (...args: unknown[]) => assets.renameImportedGlbAsset(...args),
  subscribeGlbAssets: () => () => undefined,
  getGlbAssetRevision: () => assets.revision,
  createGlbCatalogItem: (...args: unknown[]) => assets.createGlbCatalogItem(...args),
}));

const { LocalGlbImport } = await import('./local-glb-import');

// satisfies 保住 unit / upAxis 的字面量类型，直接喂给 importBrief（要 GlbUnit / GlbUpAxis）。
const ASSET = {
  key: 'local-glb:abc', name: '展台', width: 2, depth: 1, height: 0.8, unit: 'm', upAxis: 'y',
} satisfies ImportBriefInput & { key: string; name: string };

function glbFile(name = '展台.glb', size = 1024): File {
  const file = new File(['x'], name, { type: 'model/gltf-binary' });
  Object.defineProperty(file, 'size', { value: size });
  return file;
}

beforeEach(() => {
  assets.imported = [];
  assets.revision = 0;
  assets.importLocalGlb.mockReset();
  assets.importLocalGlb.mockResolvedValue(ASSET);
  assets.renameImportedGlbAsset.mockReset();
  assets.createGlbCatalogItem.mockReset();
  assets.createGlbCatalogItem.mockImplementation((input: unknown) => ({ id: 'catalog-1', ...(input as object) }));
});

function view(props: Partial<Parameters<typeof LocalGlbImport>[0]> = {}) {
  const onAdd = vi.fn();
  const rendered = render(<LocalGlbImport onAdd={onAdd} {...props} />);
  const input = rendered.container.querySelector('input.sc-glb-file') as HTMLInputElement;
  const message = () => rendered.container.querySelector('.sc-glb-status') as HTMLElement | null;
  return { ...rendered, input, message, onAdd };
}

async function pick(container: HTMLElement, file: File): Promise<void> {
  const input = container.querySelector('input.sc-glb-file') as HTMLInputElement;
  fireEvent.change(input, { target: { files: [file] } });
}

describe('LocalGlbImport 文件入口', () => {
  it('隐藏文件框只收 .glb，带读屏名', () => {
    const { input } = view();
    expect(input.getAttribute('type')).toBe('file');
    expect(input.getAttribute('accept')).toBe('.glb,model/gltf-binary');
    expect(input.getAttribute('aria-label')).toBe('选择 GLB 模型文件');
  });

  it('点入口按钮就是点文件框', () => {
    const { container, input } = view();
    const click = vi.spyOn(input, 'click').mockImplementation(() => undefined);
    fireEvent.click(container.querySelector('.sc-glb-entry') as HTMLElement);
    expect(click).toHaveBeenCalledTimes(1);
  });

  it('disabled 或 busy 时文件框不可用', () => {
    expect(view({ disabled: true }).input.disabled).toBe(true);
    expect(view().input.disabled).toBe(false);
  });

  it('导入成功：状态行说清尺寸与「只在本机本次编辑」，并把模型作为 local_sample 落画布', async () => {
    const { container, message, onAdd } = view();
    await pick(container, glbFile());
    await waitFor(() => expect(message()).not.toBeNull());
    expect(assets.importLocalGlb).toHaveBeenCalledTimes(1);
    expect(message()?.getAttribute('role')).toBe('status');
    expect(message()?.className).toContain('sc-note');
    expect(message()?.textContent).toBe(
      `已导入「展台」：${importBrief(ASSET)}。已选中，可拖动 / 旋转 / 缩放；物料面板里也能再放一次。`,
    );
    expect(assets.createGlbCatalogItem).toHaveBeenCalledWith({
      name: '展台',
      url: 'local-glb:abc',
      width: 2,
      depth: 1,
      height: 0.8,
      source: 'local_sample',
    });
    expect(onAdd).toHaveBeenCalledTimes(1);
  });

  it('校验拒绝：不是 .glb / 空文件 / 超上限，各给一句能照着改的话，且不进解析', async () => {
    const cases: Array<[File, string]> = [
      [glbFile('展台.gltf'), NOT_GLB_MESSAGE],
      [glbFile('展台.glb', 0), EMPTY_GLB_MESSAGE],
      [glbFile('展台.glb', 11 * 1024 * 1024), TOO_LARGE_GLB_MESSAGE],
    ];
    for (const [file, reason] of cases) {
      const { container, message, onAdd, unmount } = view();
      await pick(container, file);
      await waitFor(() => expect(message()).not.toBeNull());
      expect(message()?.textContent).toBe(reason);
      expect(message()?.getAttribute('role')).toBe('alert');
      expect(message()?.className).toContain('sc-warning');
      expect(assets.importLocalGlb).not.toHaveBeenCalled();
      expect(onAdd).not.toHaveBeenCalled();
      unmount();
    }
  });

  it('扩展名大小写都认（.GLB 也算）', async () => {
    const { container } = view();
    await pick(container, glbFile('展台.GLB'));
    await waitFor(() => expect(assets.importLocalGlb).toHaveBeenCalledTimes(1));
  });

  it('解析失败：把底层原因显示出来；不是 Error 时给兜底句', async () => {
    assets.importLocalGlb.mockRejectedValueOnce(new Error('模型文件超过大小上限，未载入；请改用压缩或 LOD 档位。'));
    const first = view();
    await pick(first.container, glbFile());
    await waitFor(() => expect(first.message()).not.toBeNull());
    expect(first.message()?.textContent).toBe('模型文件超过大小上限，未载入；请改用压缩或 LOD 档位。');
    expect(first.message()?.getAttribute('role')).toBe('alert');
    expect(first.onAdd).not.toHaveBeenCalled();

    assets.importLocalGlb.mockRejectedValueOnce('boom');
    const second = view();
    await pick(second.container, glbFile());
    await waitFor(() => expect(second.message()).not.toBeNull());
    expect(second.message()?.textContent).toBe('模型导入失败，请重试。');
  });

  it('没选文件（取消对话框）什么都不发生', async () => {
    const { container, message } = view();
    fireEvent.change(container.querySelector('input.sc-glb-file') as HTMLInputElement, { target: { files: [] } });
    await waitFor(() => expect(assets.importLocalGlb).not.toHaveBeenCalled());
    expect(message()).toBeNull();
  });

  it('点选单个文件：没有「一次只导入一个」提醒', async () => {
    const { container } = view();
    await pick(container, glbFile());
    await waitFor(() => expect(assets.importLocalGlb).toHaveBeenCalledTimes(1));
    expect(container.querySelector('.sc-glb-many')).toBeNull();
  });
});

describe('LocalGlbImport 拖拽', () => {
  function drop(container: HTMLElement, files: File[]): void {
    const zone = (container.querySelector('.sc-glb-bar') ?? container.querySelector('.sc-material-create')) as HTMLElement;
    fireEvent.drop(zone, { dataTransfer: { files } });
  }

  it('拖过一个文件就是导入它', async () => {
    const { container, onAdd } = view();
    drop(container, [glbFile()]);
    await waitFor(() => expect(onAdd).toHaveBeenCalledTimes(1));
  });

  it('一次拖进多个：只导入第一个文件，提醒单独一行且不被导入结果覆盖', async () => {
    const { container, onAdd } = view();
    drop(container, [glbFile('甲.glb'), glbFile('乙.glb')]);
    await waitFor(() => expect(onAdd).toHaveBeenCalledTimes(1));
    expect(assets.importLocalGlb).toHaveBeenCalledTimes(1);
    expect((assets.importLocalGlb.mock.calls[0][0] as File).name).toBe('甲.glb');
    // 2026-12-05 第三十二批：提醒从「共用状态行」改成单独一行，导入结果出来之后仍在。
    const many = container.querySelector('.sc-glb-many') as HTMLElement;
    expect(many.getAttribute('role')).toBe('alert');
    expect(many.textContent).toBe('一次只导入一个 .glb；这次只导入了第一个，其余请逐个拖进来。');
    expect((container.querySelector('.sc-glb-status') as HTMLElement).textContent).toContain('已导入「展台」');
  });

  it('单文件拖入：没有「一次只导入一个」提醒', async () => {
    const { container, onAdd } = view();
    drop(container, [glbFile()]);
    await waitFor(() => expect(onAdd).toHaveBeenCalledTimes(1));
    expect(container.querySelector('.sc-glb-many')).toBeNull();
  });

  it('多文件之后再拖一个单文件：提醒消失', async () => {
    const { container, onAdd } = view();
    drop(container, [glbFile('甲.glb'), glbFile('乙.glb')]);
    await waitFor(() => expect(onAdd).toHaveBeenCalledTimes(1));
    expect(container.querySelector('.sc-glb-many')).not.toBeNull();

    drop(container, [glbFile('丙.glb')]);
    await waitFor(() => expect(onAdd).toHaveBeenCalledTimes(2));
    expect(container.querySelector('.sc-glb-many')).toBeNull();
  });

  it('拖进来零个文件：不出提示、不导入', async () => {
    const { container, message } = view();
    drop(container, []);
    await waitFor(() => expect(assets.importLocalGlb).not.toHaveBeenCalled());
    expect(message()).toBeNull();
  });

  it('拖过上方时高亮，拖离后恢复', () => {
    const { container } = view();
    const zone = container.querySelector('.sc-material-create') as HTMLElement;
    expect(zone.className).not.toContain('is-over');
    fireEvent.dragOver(zone);
    expect(zone.className).toContain('is-over');
    fireEvent.dragLeave(zone);
    expect(zone.className).not.toContain('is-over');
  });

  it('放下后高亮立刻收掉', () => {
    const { container } = view();
    const zone = container.querySelector('.sc-material-create') as HTMLElement;
    fireEvent.dragOver(zone);
    fireEvent.drop(zone, { dataTransfer: { files: [glbFile()] } });
    expect(zone.className).not.toContain('is-over');
  });
});

describe('LocalGlbImport 已导入的模型', () => {
  beforeEach(() => {
    assets.imported = [{ ...ASSET }];
  });

  it('tile 变体：每个模型一格，入口与「再放一次」各有读屏名', () => {
    const { container } = view();
    expect(container.querySelector('.sc-glb-entry')?.getAttribute('aria-label')).toBe('导入本机模型（GLB）');
    const again = container.querySelector('.sc-glb-tile .sc-material-card') as HTMLButtonElement;
    expect(again.getAttribute('aria-label')).toBe('再放一次 展台');
    expect(again.getAttribute('title')).toBe(`展台\n${importBrief(ASSET)}`);
    expect(again.querySelector('.sc-material-name')?.textContent).toBe('展台');
  });

  it('再放一次：交出同一份尺寸与 key，状态行说「又放了一次」', () => {
    const { container, message, onAdd } = view();
    fireEvent.click(container.querySelector('.sc-glb-tile .sc-material-card') as HTMLElement);
    expect(assets.createGlbCatalogItem).toHaveBeenCalledWith({
      name: '展台',
      url: 'local-glb:abc',
      width: 2,
      depth: 1,
      height: 0.8,
      source: 'local_sample',
    });
    expect(onAdd).toHaveBeenCalledTimes(1);
    expect(message()?.textContent).toBe(`又放了一次「展台」：${importBrief(ASSET)}。`);
  });

  it('disabled 时再放一次不生效', () => {
    const { container, onAdd } = view({ disabled: true });
    fireEvent.click(container.querySelector('.sc-glb-tile .sc-material-card') as HTMLElement);
    expect(onAdd).not.toHaveBeenCalled();
  });

  it('card 变体：模型是一排芯片，列表带读屏名', () => {
    const { container } = view({ variant: 'card' });
    const list = container.querySelector('ul.sc-glb-chips') as HTMLElement;
    expect(list.getAttribute('aria-label')).toBe('本机导入的模型');
    const chip = container.querySelector('.sc-glb-chip-btn') as HTMLButtonElement;
    expect(chip.getAttribute('title')).toBe(`展台\n${importBrief(ASSET)}`);
    // 按钮里先是一枚图标 span，再是名字 span：取最后一个。
    expect(chip.lastElementChild?.textContent).toBe('展台');
  });

  it('card 变体的导入按钮文案与 tile 不同，且带说明气泡', () => {
    const { container } = view({ variant: 'card' });
    const bar = container.querySelector('.sc-glb-bar-btn') as HTMLButtonElement;
    expect(bar.lastElementChild?.textContent).toBe('导入模型');
    expect(bar.getAttribute('type')).toBe('button');
    // 说明气泡默认收起，点开才出（InfoTip 的口径，第二十二批已钉）。
    const trigger = container.querySelector('.sc-info-trigger') as HTMLButtonElement;
    expect(trigger.getAttribute('aria-label')).toBe('关于本机模型导入');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(container.querySelector('.sc-info-pop')).toBeNull();
    fireEvent.click(trigger);
    const pop = container.querySelector('.sc-info-pop') as HTMLElement;
    expect(pop.getAttribute('role')).toBe('note');
    expect(pop.textContent).toContain('本机 GLB 导入说明：');
    expect(pop.textContent).toContain('只收单文件 .glb');
    expect(pop.textContent).toContain('0.005–50 m');
    expect(pop.textContent).toContain('刷新后需重新导入');
  });

  it('没有导入过模型时 card 变体不出芯片列表', () => {
    assets.imported = [];
    const { container } = view({ variant: 'card' });
    expect(container.querySelector('ul.sc-glb-chips')).toBeNull();
  });

  it('重命名：点铅笔出输入框，回车提交新名字', () => {
    const { container } = view();
    fireEvent.click(container.querySelector('.sc-glb-edit') as HTMLElement);
    const input = container.querySelector('.sc-glb-rename input') as HTMLInputElement;
    expect(input.value).toBe('展台');
    expect(input.getAttribute('aria-label')).toBe('重命名 展台');
    expect(input.getAttribute('maxlength')).toBe('40');
    fireEvent.change(input, { target: { value: '主展台' } });
    fireEvent.submit(container.querySelector('.sc-glb-rename') as HTMLFormElement);
    expect(assets.renameImportedGlbAsset).toHaveBeenCalledWith('local-glb:abc', '主展台');
    expect(container.querySelector('.sc-glb-rename')).toBeNull();
  });

  it('重命名：失焦也提交', () => {
    const { container } = view();
    fireEvent.click(container.querySelector('.sc-glb-edit') as HTMLElement);
    const input = container.querySelector('.sc-glb-rename input') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '副展台' } });
    fireEvent.blur(input);
    expect(assets.renameImportedGlbAsset).toHaveBeenCalledWith('local-glb:abc', '副展台');
  });

  it('重命名：Esc 取消，之后的失焦不会再提交一次', () => {
    const { container } = view();
    fireEvent.click(container.querySelector('.sc-glb-edit') as HTMLElement);
    const input = container.querySelector('.sc-glb-rename input') as HTMLInputElement;
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(container.querySelector('.sc-glb-rename')).toBeNull();
    fireEvent.blur(input);
    expect(assets.renameImportedGlbAsset).not.toHaveBeenCalled();
  });

  it('重命名：清空后提交会落回默认显示名', () => {
    const { container } = view();
    fireEvent.click(container.querySelector('.sc-glb-edit') as HTMLElement);
    const input = container.querySelector('.sc-glb-rename input') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '' } });
    fireEvent.submit(container.querySelector('.sc-glb-rename') as HTMLFormElement);
    expect(assets.renameImportedGlbAsset).toHaveBeenCalledWith('local-glb:abc', importDisplayName(''));
  });

  it('重命名按钮的读屏名带模型名（多模型时不至于分不清）', () => {
    assets.imported = [{ ...ASSET }, { ...ASSET, key: 'local-glb:def', name: '音响' }];
    const { container } = view();
    expect(Array.from(container.querySelectorAll('.sc-glb-edit')).map(node => node.getAttribute('aria-label')))
      .toEqual(['重命名 展台', '重命名 音响']);
  });
});
