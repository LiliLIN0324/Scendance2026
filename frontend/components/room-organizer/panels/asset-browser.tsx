'use client';

import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { ClipboardList, Images, Layers, Plus, RailCrate, Scan, UsersRound } from '@/components/solid-icons';
import './asset-browser.css';

export type AssetCategory = 'space' | 'gaussian' | 'material' | 'people' | 'layers' | 'inventory';
type AssetPage = 'space' | 'gaussian' | 'material' | 'layers' | 'inventory';
type CreateCategory = Extract<AssetCategory, 'space' | 'gaussian' | 'material' | 'people'>;

const categories = [
  { id: 'space', page: 'space', label: '案例', createLabel: '新建案例', Icon: Images },
  { id: 'gaussian', page: 'gaussian', label: '高斯场景', createLabel: '新建高斯场景', Icon: Scan },
  { id: 'material', page: 'material', label: '物料', createLabel: '新建物料', Icon: RailCrate },
  { id: 'people', page: 'material', label: '人群', createLabel: '新建人物', Icon: UsersRound },
  { id: 'layers', page: 'layers', label: '已放置', Icon: Layers },
  { id: 'inventory', page: 'inventory', label: '清单', Icon: ClipboardList },
] as const;

const pages: readonly AssetPage[] = ['space', 'gaussian', 'material', 'layers', 'inventory'];

/**
 * 「人群」复用物料页的内容，但必须有自己独立的 tabpanel id。
 * 否则「人群」和「物料」两个 tab 的 aria-controls 都指向 asset-panel-material，
 * 读屏会对同一个面板报两次引用，而选中的「人群」tab 解析不到属于自己的 panel。
 */
function panelIdFor(categoryId: AssetCategory, page: AssetPage): string {
  return categoryId === 'people' ? 'asset-panel-people' : `asset-panel-${page}`;
}

function AssetPageShell({ page, category, domId = `asset-panel-${page}`, active, createLabel, creationOpen, creation, onCreate, children }: {
  page: AssetPage;
  /** 面板的 DOM id；默认跟着 page 走。人群与物料共用一页内容时由调用方换成人群的 id。 */
  domId?: string;
  category: AssetCategory;
  active: boolean;
  createLabel?: string;
  creationOpen: boolean;
  creation: ReactNode;
  onCreate(category: CreateCategory): void;
  children: ReactNode;
}): JSX.Element {
  const createCategory = createLabel ? category as CreateCategory : null;
  return <section
    id={domId}
    className={`sc-asset-page is-${page}`}
    data-asset-category={category}
    role="tabpanel"
    aria-labelledby={`asset-tab-${category}`}
    hidden={!active}
    tabIndex={0}
  >
    {createCategory ? <div className="sc-asset-page-tools">
      {creationOpen ? creation : <button type="button" className="sc-asset-create-command" onClick={() => onCreate(createCategory)}>
        <span className="sc-asset-create-icon"><Plus size={16} aria-hidden="true" /></span>
        <span>{createLabel}</span>
      </button>}
    </div> : null}
    <div className="sc-asset-page-content">{children}</div>
  </section>;
}

/** 六个入口共享同一页面骨架；访问过的重内容保留搜索、滚动和任务状态。 */
export function AssetBrowser({ category, open, onCategory, onCreate, creationOpen, creation, space, gaussian, material, layers, inventory, files }: {
  category: AssetCategory;
  open: boolean;
  onCategory(category: AssetCategory): void;
  onCreate(category: CreateCategory): void;
  creationOpen: boolean;
  creation: ReactNode;
  space: ReactNode;
  gaussian: ReactNode;
  material: ReactNode;
  layers: ReactNode;
  inventory: ReactNode;
  files: ReactNode;
}): JSX.Element {
  const [section, setSection] = useState<'assets' | 'files'>('assets');
  // 整页拖入的文件会由文件页收下；这里只负责把可见面板切到「文件」，让用户看到结果。
  useEffect(() => {
    const open = (): void => setSection('files');
    window.addEventListener('scendance:open-files-panel', open);
    return () => window.removeEventListener('scendance:open-files-panel', open);
  }, []);
  const visited = useRef(new Set<AssetPage>());
  const activeDefinition = categories.find(item => item.id === category)!;
  if (open) visited.current.add(activeDefinition.page);
  // 高斯页常驻监听文件页发出的上传事件；portal 页常驻承接画布面板。
  visited.current.add('gaussian');
  visited.current.add('layers');
  visited.current.add('inventory');

  function navigate(event: KeyboardEvent<HTMLButtonElement>, index: number): void {
    let next: number;
    if (event.key === 'ArrowRight') next = (index + 1) % categories.length;
    else if (event.key === 'ArrowLeft') next = (index + categories.length - 1) % categories.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = categories.length - 1;
    else return;
    event.preventDefault();
    onCategory(categories[next]!.id);
    event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
  }

  const content: Record<AssetPage, ReactNode> = { space, gaussian, material, layers, inventory };
  // 选中底是一块滑动的方块：按当前分类序号走 transform，不再逐个按钮自己切换底色。
  const activeCategoryIndex = Math.max(0, categories.findIndex(item => item.id === category));

  return <div className="sc-asset-browser">
    <nav className="sc-asset-root-tabs" aria-label="资源类型">
      <button type="button" aria-pressed={section === 'assets'} onClick={() => setSection('assets')}>素材</button>
      <button type="button" aria-pressed={section === 'files'} onClick={() => setSection('files')}>文件</button>
    </nav>
    <nav className="sc-asset-categories" role="tablist" aria-label="素材分类" hidden={section !== 'assets'}>
      <span
        aria-hidden="true"
        className="sc-asset-categories-pill"
        style={{
          width: `calc((100% - 20px - ${(categories.length - 1) * 3}px) / ${categories.length})`,
          transform: `translateX(calc(${activeCategoryIndex} * (100% + 3px)))`,
        }}
      />
      {categories.map(({ id, page, label, Icon }, index) => <button
        key={id} id={`asset-tab-${id}`} type="button" role="tab"
        aria-label={label} title={label} aria-selected={category === id}
        aria-controls={panelIdFor(id, page)} tabIndex={category === id ? 0 : -1}
        onClick={() => onCategory(id)} onKeyDown={event => navigate(event, index)}
      ><Icon size={21} aria-hidden="true" /><span className="sc-asset-tab-label">{label}</span></button>)}
    </nav>
    {pages.map(page => {
      const active = section === 'assets' && activeDefinition.page === page;
      const pageCategory = active ? category : categories.find(item => item.page === page)!.id;
      const definition = categories.find(item => item.id === pageCategory)!;
      // 同一块 panel 一次只服务一个分类：选中「人群」时就换成人群的 id，
      // 内容与滚动状态都留在原节点上，不复制物料页的整棵 DOM。
      return <AssetPageShell
        key={page}
        page={page}
        domId={active ? panelIdFor(category, page) : `asset-panel-${page}`}
        category={pageCategory}
        active={active}
        {...('createLabel' in definition ? { createLabel: definition.createLabel } : {})}
        creationOpen={active && creationOpen}
        creation={creation}
        onCreate={onCreate}
      >{visited.current.has(page) ? content[page] : null}</AssetPageShell>;
    })}
    <div className="sc-asset-file-page" hidden={section !== 'files'}>{files}</div>
  </div>;
}
