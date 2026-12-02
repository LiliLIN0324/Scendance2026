// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FileBrowser } from './file-browser';

const mocks = vi.hoisted(() => ({
  listSources: vi.fn(),
  listFiles: vi.fn(),
  storeFiles: vi.fn(),
  deleteFile: vi.fn(),
}));

vi.mock('@/lib/source-storage', () => ({ listStoredSources: mocks.listSources }));
vi.mock('../lib/asset-files', () => ({ listAssetFiles: mocks.listFiles, storeAssetFiles: mocks.storeFiles, deleteAssetFile: mocks.deleteFile }));

describe('文件页', () => {
  afterEach(cleanup);
  beforeEach(() => {
    vi.clearAllMocks();
    Object.defineProperty(URL, 'createObjectURL', { value: vi.fn(() => 'blob:preview'), configurable: true });
    Object.defineProperty(URL, 'revokeObjectURL', { value: vi.fn(), configurable: true });
    mocks.listSources.mockResolvedValue([]);
    mocks.listFiles.mockResolvedValue([
      { id: 'video', scope: 'project-a', name: '现场.mp4', mimeType: 'video/mp4', size: 2048, createdAt: 2, blob: new Blob(['v']) },
      { id: 'doc', scope: 'project-a', name: '需求.pdf', mimeType: 'application/pdf', size: 1024, createdAt: 1, blob: new Blob(['d']) },
    ]);
    mocks.storeFiles.mockResolvedValue([]);
    mocks.deleteFile.mockResolvedValue(undefined);
  });

  it('collects project files and filters by type', async () => {
    render(<FileBrowser scope="project-a"/>);
    expect(await screen.findByText('现场.mp4')).toBeTruthy();
    expect(screen.getByText('需求.pdf')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '视频' }));
    expect(screen.getByText('现场.mp4')).toBeTruthy();
    expect(screen.queryByText('需求.pdf')).toBeNull();
  });

  it('saves uploads into the current project file library', async () => {
    render(<FileBrowser scope="project-a"/>);
    const input = screen.getByLabelText('上传文件');
    const file = new File(['brief'], 'brief.docx', { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
    fireEvent.change(input, { target: { files: [file] } });
    await waitFor(() => expect(mocks.storeFiles).toHaveBeenCalledWith('project-a', [file]));
  });

  it('keeps the Gaussian upload entry in Files', () => {
    const request = vi.fn();
    window.addEventListener('scendance:upload-gaussian', request);
    render(<FileBrowser scope="project-a"/>);
    fireEvent.click(screen.getByRole('button', { name: '新建文件' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '高斯场景' }));
    expect(request).toHaveBeenCalledOnce();
    window.removeEventListener('scendance:upload-gaussian', request);
  });

  it('上传文件与高斯场景并成一行「新建文件」，两个入口都在菜单里', async () => {
    render(<FileBrowser scope="project-a"/>);
    // 位置：筛选行只剩五个类型筛，两枚入口不在这一行。
    const filterRow = document.querySelector('.sc-file-filter-row') as HTMLElement;
    expect(filterRow.querySelectorAll('button')).toHaveLength(5);

    const command = screen.getByRole('button', { name: '新建文件' });
    expect(command.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(command);
    expect(command.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('menu', { name: '新建文件' })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: '上传文件' })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: '高斯场景' })).toBeTruthy();

    // 选完就收：菜单不再挂着。
    fireEvent.click(screen.getByRole('menuitem', { name: '上传文件' }));
    expect(screen.queryByRole('menu', { name: '新建文件' })).toBeNull();
  });

  it('「全部」下生成库有货、上传为空：不再画一整块「暂无文件」', async () => {
    mocks.listFiles.mockResolvedValue([]);
    render(<FileBrowser scope="project-a" generated={<div>生成库内容</div>}/>);
    expect(screen.getByText('生成库内容')).toBeTruthy();
    // 上传那组读完之前是「正在读取文件…」；读完且一条都没有时，整块空态都不该出现。
    await waitFor(() => expect(screen.queryByText('正在读取文件…')).toBeNull());
    expect(screen.queryByText('暂无文件')).toBeNull();
  });

  it('没有生成库且上传为空：空态照旧出现', async () => {
    mocks.listFiles.mockResolvedValue([]);
    render(<FileBrowser scope="project-a"/>);
    expect(await screen.findByText('暂无文件')).toBeTruthy();
  });

  it('本机存储要说清楚会丢，并给出逐个删除', async () => {
    render(<FileBrowser scope="project-a"/>);
    expect(await screen.findByText('现场.mp4')).toBeTruthy();
    expect(screen.getByText('上传的文件只存本机，换设备或清缓存会丢。')).toBeTruthy();

    // 第一下只问，不删。
    fireEvent.click(screen.getByRole('button', { name: '删除 现场.mp4' }));
    expect(mocks.deleteFile).not.toHaveBeenCalled();
    const confirm = screen.getByRole('button', { name: '确认删除 现场.mp4' });
    expect(confirm.textContent).toBe('确认删除');
    // 第二下才落库。
    fireEvent.click(confirm);
    await waitFor(() => expect(mocks.deleteFile).toHaveBeenCalledWith('project-a', 'video'));
  });

  it('删除失败时把原因摆在提示行，按钮退回第一步', async () => {
    mocks.deleteFile.mockRejectedValueOnce(new Error('本机空间被占用，稍后再删。'));
    render(<FileBrowser scope="project-a"/>);
    fireEvent.click(await screen.findByRole('button', { name: '删除 需求.pdf' }));
    fireEvent.click(screen.getByRole('button', { name: '确认删除 需求.pdf' }));
    expect((await screen.findByRole('alert')).textContent).toBe('本机空间被占用，稍后再删。');
    expect(screen.getByRole('button', { name: '删除 需求.pdf' })).toBeTruthy();
  });

  it('文件超限的报错原样摆在页面上', async () => {
    mocks.storeFiles.mockRejectedValueOnce(new Error('大场景.mov 超过 100 MB，未保存。'));
    render(<FileBrowser scope="project-a"/>);
    const input = screen.getByLabelText('上传文件');
    const file = new File(['x'], '大场景.mov', { type: 'video/quicktime' });
    fireEvent.change(input, { target: { files: [file] } });
    expect((await screen.findByRole('alert')).textContent).toBe('大场景.mov 超过 100 MB，未保存。');
  });

  it('生成和上传都在时加「生成/上传」分组标头，只有一边时不加', async () => {
    const { unmount } = render(<FileBrowser scope="project-a" generated={<div>生成库内容</div>}/>);
    expect(await screen.findByText('现场.mp4')).toBeTruthy();
    expect(screen.getByRole('heading', { name: '生成' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: '上传' })).toBeTruthy();
    unmount();

    mocks.listFiles.mockResolvedValue([]);
    render(<FileBrowser scope="project-a" generated={<div>生成库内容</div>}/>);
    expect(screen.getByText('生成库内容')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: '生成' })).toBeNull();
  });

  it('菜单支持上下键移动焦点，Esc 收起并把焦点还给触发器', () => {
    render(<FileBrowser scope="project-a"/>);
    const command = screen.getByRole('button', { name: '新建文件' });
    fireEvent.click(command);
    const items = screen.getAllByRole('menuitem');
    expect(document.activeElement).toBe(items[0]);
    fireEvent.keyDown(items[0], { key: 'ArrowDown' });
    expect(document.activeElement).toBe(items[1]);
    fireEvent.keyDown(items[1], { key: 'ArrowDown' });
    expect(document.activeElement).toBe(items[0]);
    fireEvent.keyDown(items[0], { key: 'Escape' });
    expect(screen.queryByRole('menu', { name: '新建文件' })).toBeNull();
    expect(document.activeElement).toBe(command);
  });

  it('大小按量级换单位，2 MB 不再写成 2048 KB', async () => {
    mocks.listFiles.mockResolvedValue([
      { id: 'big', scope: 'project-a', name: '大场景.mov', mimeType: 'video/quicktime', size: 2 * 1024 * 1024, createdAt: 3, blob: new Blob(['v']) },
    ]);
    render(<FileBrowser scope="project-a"/>);
    expect(await screen.findByText('视频 · 2 MB')).toBeTruthy();
  });

  it('搜索按名字过滤，搜不到时给清空提示', async () => {
    render(<FileBrowser scope="project-a"/>);
    await screen.findByText('现场.mp4');
    const search = screen.getByLabelText('搜索文件');
    fireEvent.change(search, { target: { value: '需求' } });
    expect(screen.getByText('需求.pdf')).toBeTruthy();
    expect(screen.queryByText('现场.mp4')).toBeNull();
    fireEvent.change(search, { target: { value: '不存在' } });
    expect(screen.getByText('没有匹配的文件')).toBeTruthy();
    expect(screen.getByText('换个关键词，或清空搜索。')).toBeTruthy();
  });

  it('排序切到名称后按名称排，默认按最新在前', async () => {
    mocks.listFiles.mockResolvedValue([
      { id: 'a', scope: 'project-a', name: 'a.mp4', mimeType: 'video/mp4', size: 10, createdAt: 1, blob: new Blob(['a']) },
      { id: 'b', scope: 'project-a', name: 'b.pdf', mimeType: 'application/pdf', size: 20, createdAt: 2, blob: new Blob(['b']) },
    ]);
    render(<FileBrowser scope="project-a"/>);
    await screen.findByText('b.pdf');
    const names = () => [...document.querySelectorAll('.sc-file-grid li strong')].map(node => node.textContent);
    expect(names()).toEqual(['b.pdf', 'a.mp4']);
    fireEvent.change(screen.getByLabelText('排序'), { target: { value: 'name' } });
    expect(names()).toEqual(['a.mp4', 'b.pdf']);
  });

  it('把文件拖进页面就能上传，并让面板切到文件页', async () => {
    const request = vi.fn();
    window.addEventListener('scendance:open-files-panel', request);
    render(<FileBrowser scope="project-a"/>);
    const file = new File(['x'], 'drop.pdf', { type: 'application/pdf' });
    const section = document.querySelector('.sc-file-browser') as HTMLElement;
    fireEvent.dragEnter(section, { dataTransfer: { types: ['Files'], files: [file] } });
    expect(screen.getByText('松开即可上传')).toBeTruthy();
    fireEvent.drop(section, { dataTransfer: { types: ['Files'], files: [file] } });
    await waitFor(() => expect(mocks.storeFiles).toHaveBeenCalledWith('project-a', [file]));
    expect(request).toHaveBeenCalledOnce();
    expect(screen.queryByText('松开即可上传')).toBeNull();
    window.removeEventListener('scendance:open-files-panel', request);
  });

  it('拖到文件页以外（画布/页面空白）也能收下', async () => {
    render(<FileBrowser scope="project-a"/>);
    const file = new File(['y'], 'anywhere.png', { type: 'image/png' });
    fireEvent.drop(document.body, { dataTransfer: { types: ['Files'], files: [file] } });
    await waitFor(() => expect(mocks.storeFiles).toHaveBeenCalledWith('project-a', [file]));
  });

  it('遮罩贴素材面板的框，不铺满视口', () => {
    const panel = document.createElement('div');
    panel.className = 'sc-asset-browser';
    panel.getBoundingClientRect = () => ({ left: 20, top: 30, width: 320, height: 500, right: 340, bottom: 530, x: 20, y: 30, toJSON: () => ({}) }) as DOMRect;
    document.body.appendChild(panel);
    render(<FileBrowser scope="project-a"/>);
    fireEvent.dragEnter(document.body, { dataTransfer: { types: ['Files'], files: [new File(['z'], 'box.png', { type: 'image/png' })] } });
    const overlay = screen.getByText('松开即可上传');
    expect(overlay.className).toBe('sc-file-drop');
    expect(overlay.style.width).toBe('320px');
    expect(overlay.style.height).toBe('500px');
    expect(overlay.style.left).toBe('20px');
    panel.remove();
  });

  it('拖动停住后遮罩自己收掉，不等 leave', async () => {
    render(<FileBrowser scope="project-a"/>);
    const file = new File(['s'], 'stuck.png', { type: 'image/png' });
    fireEvent.dragEnter(document.body, { dataTransfer: { types: ['Files'], files: [file] } });
    fireEvent.dragOver(document.body, { dataTransfer: { types: ['Files'], files: [file] } });
    expect(screen.getByText('松开即可上传')).toBeTruthy();
    await waitFor(() => expect(screen.queryByText('松开即可上传')).toBeNull(), { timeout: 1500 });
  });

  it('拖的是物件库条目（无 files）时不接管', () => {
    render(<FileBrowser scope="project-a"/>);
    fireEvent.drop(document.body, { dataTransfer: { types: ['text/plain'], files: [] } });
    expect(mocks.storeFiles).not.toHaveBeenCalled();
    expect(screen.queryByText('松开即可上传')).toBeNull();
  });

  it('保存大文件时先报正在保存，完成就收', async () => {
    let finish: (() => void) | undefined;
    mocks.storeFiles.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
    render(<FileBrowser scope="project-a"/>);
    await screen.findByText('现场.mp4');
    const file = new File(['x'], 'big.mov', { type: 'video/quicktime' });
    fireEvent.change(screen.getByLabelText('上传文件'), { target: { files: [file] } });
    expect((await screen.findByRole('status')).textContent).toBe('正在保存 1 个文件…');
    finish?.();
    await waitFor(() => expect(screen.queryByText('正在保存 1 个文件…')).toBeNull());
  });

  it('预览在面板内弹层打开，Esc 关闭并还焦点给缩略图', async () => {
    render(<FileBrowser scope="project-a"/>);
    const opener = await screen.findByRole('button', { name: '打开 现场.mp4' });
    opener.focus();
    fireEvent.click(opener);
    const dialog = screen.getByRole('dialog', { name: '现场.mp4' });
    expect(dialog).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: '关闭' })));
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '现场.mp4' })).toBeNull());
    expect(document.activeElement).toBe(opener);
  });
});
