// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useEffect, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AssetBrowser, type AssetCategory } from './asset-browser';

afterEach(cleanup);

function Harness({ onMount = () => {} }: { onMount?: () => void }): JSX.Element {
  const [category, setCategory] = useState<AssetCategory>('space');
  const [open, setOpen] = useState(true);
  const [creationOpen, setCreationOpen] = useState(false);
  return <>
    <button onClick={() => setOpen(value => !value)}>开关素材</button>
    <aside hidden={!open}>
      <AssetBrowser category={category} open={open} onCategory={setCategory}
        onCreate={() => setCreationOpen(true)} creationOpen={creationOpen} creation={<div data-testid="inline-generation">生成表单</div>}
        space={<input aria-label="搜索空间" defaultValue="" />}
        gaussian={<div data-testid="gaussian-library">高斯场景库</div>}
        material={<MountedMaterial onMount={onMount} />}
        layers={<div data-testid="layers-host"><input aria-label="搜索已放置物件" /></div>}
        inventory={<div data-testid="inventory-host">物料清单</div>}
        files={<div data-testid="file-browser">文件列表</div>}/>
    </aside>
  </>;
}

function MountedMaterial({ onMount }: { onMount(): void }): JSX.Element {
  useEffect(onMount, [onMount]);
  return <input aria-label="搜索物料" />;
}

describe('统一素材面板', () => {
  it('routes every category through the same page shell and content layer', () => {
    const { container } = render(<Harness />);
    const pages = [...container.querySelectorAll<HTMLElement>('.sc-asset-page')];
    expect(pages).toHaveLength(5);
    expect(pages.every(page => page.querySelector(':scope > .sc-asset-page-content'))).toBe(true);
    expect(screen.getAllByRole('tab').map(tab => tab.getAttribute('aria-label'))).toEqual(['案例', '高斯场景', '物料', '人群', '已放置', '清单']);
  });

  it('shows cases, Gaussian scenes and the other three peer categories', () => {
    render(<Harness />);
    expect(screen.getAllByRole('tab').map(tab => tab.getAttribute('aria-label'))).toEqual(['案例', '高斯场景', '物料', '人群', '已放置', '清单']);
    expect(screen.getByRole('tab', { name: '案例' }).getAttribute('aria-selected')).toBe('true');
    fireEvent.click(screen.getByRole('tab', { name: '物料' }));
    expect(screen.getAllByRole('tabpanel')).toHaveLength(1);
    expect(screen.getByRole('tabpanel').getAttribute('aria-labelledby')).toBe('asset-tab-material');
    expect(screen.getByLabelText('搜索空间').closest('[role="tabpanel"]')?.hasAttribute('hidden')).toBe(true);
  });

  it('places the layer tree and placed objects in a peer category', () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('tab', { name: '已放置' }));
    expect(screen.getByRole('tabpanel').getAttribute('aria-labelledby')).toBe('asset-tab-layers');
    expect(screen.getByTestId('layers-host')).toBeTruthy();
    expect(screen.getByLabelText('搜索已放置物件')).toBeTruthy();
  });

  it('places the inventory beside the other five categories', () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('tab', { name: '清单' }));
    expect(screen.getByTestId('inventory-host')).toBeTruthy();
    expect(screen.getByRole('tabpanel').getAttribute('aria-labelledby')).toBe('asset-tab-inventory');
  });

  it('separates files from asset categories without unmounting either side', () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: '文件' }));
    expect(screen.getByTestId('file-browser')).toBeTruthy();
    expect(screen.queryByRole('tab')).toBeNull();
    // 2026-12-01 用户截图：分类图标条在文件页还挂着。CSS 的 display:grid 不会读 hidden，
    // 所以这里钉住属性本身（真浏览器里由 .sc-asset-categories[hidden] 收口）。
    expect(screen.getByLabelText('素材分类').getAttribute('hidden')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '素材' }));
    expect(screen.getByRole('tab', { name: '案例' })).toBeTruthy();
    expect(screen.getByLabelText('素材分类').getAttribute('hidden')).toBeNull();
  });

  it('shows people as a peer category while reusing the retained material page', () => {
    const mounted = vi.fn();
    render(<Harness onMount={mounted} />);
    fireEvent.click(screen.getByRole('tab', { name: '物料' }));
    const materialPage = screen.getByRole('tabpanel');
    fireEvent.click(screen.getByRole('tab', { name: '人群' }));
    expect(screen.getByRole('tabpanel')).toBe(materialPage);
    expect(materialPage.getAttribute('aria-labelledby')).toBe('asset-tab-people');
    expect(mounted).toHaveBeenCalledTimes(1);
  });

  it('retains visited pages and search values across categories and close/reopen', () => {
    const mounted = vi.fn();
    render(<Harness onMount={mounted} />);
    expect(mounted).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('tab', { name: '物料' }));
    const input = screen.getByLabelText('搜索物料');
    fireEvent.change(input, { target: { value: '帐篷' } });
    const page = input.closest('[role="tabpanel"]')!;
    page.scrollTop = 120;
    fireEvent.click(screen.getByRole('tab', { name: '案例' }));
    fireEvent.click(screen.getByRole('tab', { name: '物料' }));
    fireEvent.click(screen.getByText('开关素材'));
    expect(screen.queryByRole('tab')).toBeNull();
    fireEvent.click(screen.getByText('开关素材'));
    expect(screen.getByLabelText('搜索物料')).toBe(input);
    expect((input as HTMLInputElement).value).toBe('帐篷');
    expect(page.scrollTop).toBe(120);
    expect(mounted).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('tab', { name: '物料' }).getAttribute('aria-selected')).toBe('true');
  });

  it('does not split one material into competing 3D and icon libraries', () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('tab', { name: '物料' }));
    expect(screen.queryByRole('button', { name: '3D 物品' })).toBeNull();
    expect(screen.queryByRole('button', { name: '规划图标' })).toBeNull();
    expect(screen.getByLabelText('搜索物料')).toBeTruthy();
  });

  it('supports arrow keys, Home and End with matching focus and selected state', () => {
    render(<Harness />);
    fireEvent.keyDown(screen.getByRole('tab', { name: '案例' }), { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: '清单' }));
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: '案例' }));
    fireEvent.keyDown(document.activeElement!, { key: 'End' });
    expect(screen.getByRole('tab', { name: '清单' }).getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(document.activeElement!, { key: 'Home' });
    expect(screen.getByRole('tab', { name: '案例' }).tabIndex).toBe(0);
    expect(screen.getByRole('tab', { name: '物料' }).tabIndex).toBe(-1);
  });

  it('puts generation at the top of its matching category', () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('tab', { name: '高斯场景' }));
    fireEvent.click(screen.getByRole('button', { name: '新建高斯场景' }));
    expect(screen.getByTestId('inline-generation')).toBeTruthy();
    expect(screen.getByTestId('gaussian-library')).toBeTruthy();
  });

  it('整页拖入文件后把可见面板切到「文件」', () => {
    const { container } = render(<Harness />);
    const filePage = container.querySelector('.sc-asset-file-page') as HTMLElement;
    expect(filePage.hasAttribute('hidden')).toBe(true);
    act(() => { window.dispatchEvent(new Event('scendance:open-files-panel')); });
    expect(screen.getByRole('button', { name: '文件' }).getAttribute('aria-pressed')).toBe('true');
    expect(filePage.hasAttribute('hidden')).toBe(false);
  });
});
