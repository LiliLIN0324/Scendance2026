// @vitest-environment jsdom
/**
 * 采集回执卡护栏（2026-12-05 第十七批）。
 *
 * 为什么补：回执是现场证据的出口——存成图片发群、复制文字贴给同事、调系统分享。
 * 三条出口任一条坏了，用户会以为「回执已经发出去了」而实际没有；零测试。
 * 钉住：五行数据与取整口径、评分与结论色、页脚必须写明「不代表重建已成功」；
 * 复制/分享/存图的成功与失败文案各自如实；存图文件名带当天日期、画布按 2 倍导出。
 */
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReceiptCard, type ReceiptCardProps } from './receipt-card';

const base: ReceiptCardProps = {
  total: 82,
  verdictLabel: '可以出 3D',
  verdictTone: 'ready',
  stations: 6,
  layers: 2,
  coverageDeg: 287.4,
  gpsCoverage: 0.666,
  scaleText: '已知 12 m 墙面',
  generatedAt: Date.UTC(2026, 11, 5, 2, 0, 0),
};

const writeText = vi.fn();
const share = vi.fn();

function setClipboard() {
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
}

function setShare(impl: typeof share | undefined) {
  Object.defineProperty(navigator, 'share', { value: impl, configurable: true, writable: true });
}

beforeEach(() => {
  writeText.mockReset().mockResolvedValue(undefined);
  share.mockReset().mockResolvedValue(undefined);
  setClipboard();
  setShare(undefined);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function noteText(container: HTMLElement): string {
  return container.querySelector('p.cg-note[role="status"]')?.textContent ?? '';
}

describe('ReceiptCard 展示', () => {
  it('评分、结论与五行数据按口径取整', () => {
    const { container } = render(<ReceiptCard {...base} />);
    expect(container.querySelector('.cg-receipt-card-score strong')?.textContent).toBe('82');
    expect(container.querySelector('.cg-receipt-card-score span')?.textContent).toBe('/ 100');
    const verdict = container.querySelector('.cg-verdict');
    expect(verdict?.textContent).toBe('可以出 3D');
    expect(verdict?.className).toContain('cg-verdict--ready');
    const rows = [...container.querySelectorAll('.cg-receipt-card-rows div')].map(node => [
      node.querySelector('dt')?.textContent, node.querySelector('dd')?.textContent,
    ]);
    expect(rows).toEqual([
      ['机位', '6 个'],
      ['层数', '2 / 3'],
      ['环向覆盖', '287°'],
      ['GPS 覆盖', '67%'],
      ['真实尺度', '已知 12 m 墙面'],
    ]);
  });

  it('页脚写明自检不等于重建成功', () => {
    const { container } = render(<ReceiptCard {...base} />);
    expect(container.querySelector('.cg-receipt-card-foot')?.textContent)
      .toBe('scendance.capture/v1 · 现场自检，不代表重建已成功');
    expect(container.textContent).toContain('重建产物在上一步「出 3D」里导出。');
  });

  it('时间戳跟着 generatedAt 走', () => {
    const { container } = render(<ReceiptCard {...base} />);
    const expected = new Date(base.generatedAt as number).toLocaleString('zh-CN', { hour12: false });
    expect(container.querySelector('.cg-receipt-card-top')?.textContent).toContain(expected);
  });
});

describe('ReceiptCard 复制文字', () => {
  it('复制五段摘要并回报成功', async () => {
    const { container, getByText } = render(<ReceiptCard {...base} />);
    fireEvent.click(getByText('复制文字'));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    const lines = String(writeText.mock.calls[0][0]).split('\n');
    expect(lines[0]).toBe('幕景 · 拍摄场地回执');
    expect(lines[2]).toBe('评分 82/100 · 可以出 3D');
    expect(lines[3]).toBe('机位 6 个 · 层数 2 / 3 · 环向覆盖 287° · GPS 覆盖 67% · 真实尺度 已知 12 m 墙面');
    expect(lines[4]).toBe('scendance.capture/v1');
    await waitFor(() => expect(noteText(container)).toContain('回执文字已复制。'));
  });

  it('剪贴板被拒时如实提示手动复制', async () => {
    writeText.mockRejectedValue(new Error('denied'));
    const { container, getByText } = render(<ReceiptCard {...base} />);
    fireEvent.click(getByText('复制文字'));
    await waitFor(() => expect(noteText(container)).toContain('浏览器不允许自动复制，请手动选文字。'));
  });
});

describe('ReceiptCard 系统分享', () => {
  it('不支持系统分享时回落复制并说明', async () => {
    const { container, getByText } = render(<ReceiptCard {...base} />);
    fireEvent.click(getByText('分享'));
    await waitFor(() => expect(noteText(container))
      .toContain('这个浏览器不支持系统分享；已复制文字，粘贴给对方即可。'));
    expect(writeText).toHaveBeenCalledTimes(1);
  });

  it('不支持分享且复制也被拦时如实说两件都不可用', async () => {
    writeText.mockRejectedValue(new Error('denied'));
    const { container, getByText } = render(<ReceiptCard {...base} />);
    fireEvent.click(getByText('分享'));
    await waitFor(() => expect(noteText(container))
      .toContain('系统分享不可用，复制也被浏览器拦住了。'));
  });

  it('支持系统分享时调起并回报', async () => {
    setShare(share);
    const { container, getByText } = render(<ReceiptCard {...base} />);
    fireEvent.click(getByText('分享'));
    await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
    expect(share.mock.calls[0][0].title).toBe('幕景 · 拍摄场地回执');
    expect(String(share.mock.calls[0][0].text)).toContain('评分 82/100');
    await waitFor(() => expect(noteText(container)).toContain('已调起系统分享。'));
    expect(writeText).not.toHaveBeenCalled();
  });

  it('用户取消分享时不谎报已发出', async () => {
    setShare(share);
    share.mockRejectedValue(new Error('AbortError'));
    const { container, getByText } = render(<ReceiptCard {...base} />);
    fireEvent.click(getByText('分享'));
    await waitFor(() => expect(noteText(container)).toContain('分享被取消。'));
  });
});

describe('ReceiptCard 存成图片', () => {
  it('浏览器没有画布时如实报错', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const { container, getByTestId } = render(<ReceiptCard {...base} />);
    fireEvent.click(getByTestId('receipt-image'));
    await waitFor(() => expect(noteText(container)).toContain('这个浏览器不支持画布导出。'));
  });

  it('按 2 倍导出并用当天日期命名', async () => {
    const context = {
      scale: vi.fn(), fillRect: vi.fn(), fillText: vi.fn(),
      measureText: vi.fn(() => ({ width: 40 })),
      fillStyle: '', font: '',
    };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as never);
    let canvasSize: { width: number; height: number } | null = null;
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (
      this: HTMLCanvasElement, callback: (blob: Blob | null) => void,
    ) {
      canvasSize = { width: this.width, height: this.height };
      callback(new Blob(['png'], { type: 'image/png' }));
    });
    const createObjectURL = vi.fn(() => 'blob:receipt');
    const revokeObjectURL = vi.fn();
    vi.stubGlobal('URL', Object.assign(class extends URL {}, { createObjectURL, revokeObjectURL }));
    const downloads: string[] = [];
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) { downloads.push(this.download); });

    const { container, getByTestId } = render(<ReceiptCard {...base} />);
    fireEvent.click(getByTestId('receipt-image'));
    await waitFor(() => expect(noteText(container)).toContain('回执图片已保存，可直接发群。'));
    expect(canvasSize).toEqual({ width: 2160, height: 2700 });
    expect(context.scale).toHaveBeenCalledWith(2, 2);
    expect(downloads).toEqual(['scendance-capture-2026-12-05.png']);
    expect(click).toHaveBeenCalledTimes(1);
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });

  it('画布没生成图片时如实报错，不谎报已保存', async () => {
    const context = {
      scale: vi.fn(), fillRect: vi.fn(), fillText: vi.fn(),
      measureText: vi.fn(() => ({ width: 40 })),
      fillStyle: '', font: '',
    };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as never);
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (
      this: HTMLCanvasElement, callback: (blob: Blob | null) => void,
    ) { callback(null); });
    const { container, getByTestId } = render(<ReceiptCard {...base} />);
    fireEvent.click(getByTestId('receipt-image'));
    await waitFor(() => expect(noteText(container)).toContain('画布没有生成图片。'));
  });
});
