// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FileBrowser } from './file-browser';

const mocks = vi.hoisted(() => ({
  listSources: vi.fn(),
  listFiles: vi.fn(),
  storeFiles: vi.fn(),
}));

vi.mock('@/lib/source-storage', () => ({ listStoredSources: mocks.listSources }));
vi.mock('../lib/asset-files', () => ({ listAssetFiles: mocks.listFiles, storeAssetFiles: mocks.storeFiles }));

describe('文件页', () => {
  afterEach(cleanup);
  beforeEach(() => {
    mocks.listSources.mockResolvedValue([]);
    mocks.listFiles.mockResolvedValue([
      { id: 'video', scope: 'project-a', name: '现场.mp4', mimeType: 'video/mp4', size: 2048, createdAt: 2, blob: new Blob(['v']) },
      { id: 'doc', scope: 'project-a', name: '需求.pdf', mimeType: 'application/pdf', size: 1024, createdAt: 1, blob: new Blob(['d']) },
    ]);
    mocks.storeFiles.mockResolvedValue([]);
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
});
