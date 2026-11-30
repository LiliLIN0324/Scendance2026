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
    fireEvent.click(screen.getByRole('button', { name: '高斯场景' }));
    expect(request).toHaveBeenCalledOnce();
    window.removeEventListener('scendance:upload-gaussian', request);
  });
});
