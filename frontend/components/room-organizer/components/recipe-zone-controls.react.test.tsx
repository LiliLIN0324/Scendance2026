// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRecipeZoneRule, type SmartZoneRule } from '../lib/smart-zone-layout';
import { listPersonalZoneRecipes, loadRecipeCatalog } from '../lib/event-recipes/registry';
import { MAX_RECIPE_FILE_BYTES, PERSONAL_RECIPE_KEY } from '../lib/personal-zone-recipes';
import RecipeZoneControls from './recipe-zone-controls';

vi.mock('../lib/event-recipes/registry', async importOriginal => ({
  ...await importOriginal<typeof import('../lib/event-recipes/registry')>(),
  loadRecipeCatalog: vi.fn(),
}));

beforeEach(() => {
  window.localStorage.clear();
  vi.mocked(loadRecipeCatalog).mockReset().mockResolvedValue(new Map());
});

function props() {
  return { zoneName: '站立观演', onApply: vi.fn(), onDisable: vi.fn(), onPreview: vi.fn() };
}

const recipe = { id: 'zone-standing', version: 1, params: { perPersonM2: 1 }, seed: 0 };

/** 同一条配方，只改朝向——撤销 / 重做后 rule.recipe 没变，只有 rule.config 变了。 */
function ruleWith(angle: number): SmartZoneRule {
  return createRecipeZoneRule(recipe, {}, angle);
}

afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('配方预览与应用隔离', () => {
  it('200 ms 只预览最后一版，明确 Apply 才执行一次事务并保留排除槽', async () => {
    vi.useFakeTimers();
    const input = props();
    const rule = createRecipeZoneRule({ ...recipe, variant: 'standing' }, {}, 90, ['recipe:1']);
    render(<RecipeZoneControls {...input} rule={rule} />);
    fireEvent.change(screen.getByRole('spinbutton', { name: '配方朝向' }), { target: { value: '125' } });
    act(() => { vi.advanceTimersByTime(100); });
    fireEvent.change(screen.getByRole('spinbutton', { name: '配方朝向' }), { target: { value: '135' } });
    await act(async () => { vi.advanceTimersByTime(199); });
    expect(input.onPreview).not.toHaveBeenCalled();
    await act(async () => { vi.advanceTimersByTime(1); });
    expect(input.onPreview).toHaveBeenCalledTimes(1);
    expect(input.onPreview.mock.calls[0]![0]).toMatchObject({ config: { rotationDeg: 135 }, recipe: { seed: 0, variant: 'standing' }, excludedSlots: ['recipe:1'] });
    expect(input.onApply).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '更新配方' })); });
    expect(input.onApply).toHaveBeenCalledExactlyOnceWith(input.onPreview.mock.calls[0]![0]);
    expect(input.onApply.mock.calls[0]![0].managed).toBe(rule.managed);
  });

  it('用途仍可选；朝向与参数同一两列容器，切换用途只生成候选', async () => {
    vi.useFakeTimers();
    const input = props();
    render(<RecipeZoneControls {...input} />);
    const angle = screen.getByRole('spinbutton', { name: '配方朝向' });
    expect(angle.closest('.sc-recipe-params')).toBeTruthy();
    expect(screen.queryByRole('combobox', { name: '分区配方' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '用途：站立观演' }));
    fireEvent.click(screen.getByRole('option', { name: '摊位' }));
    await act(async () => { vi.advanceTimersByTime(200); });
    expect(input.onPreview.mock.calls[0]![0].recipe.id).toBe('zone-booths');
    expect(input.onApply).not.toHaveBeenCalled();
  });

  it('inactive 初始不预览；隐藏保留输入并撤预览，重新激活仍需 Apply', async () => {
    vi.useFakeTimers();
    const input = props();
    const ui = render(<RecipeZoneControls {...input} active={false} />);
    await act(async () => { vi.advanceTimersByTime(500); });
    expect(loadRecipeCatalog).not.toHaveBeenCalled();
    expect(screen.queryByRole('spinbutton', { name: '配方朝向' })).toBeNull();
    ui.rerender(<RecipeZoneControls {...input} />);
    const angle = screen.getByRole('spinbutton', { name: '配方朝向' }) as HTMLInputElement;
    fireEvent.change(angle, { target: { value: '135' } });
    await act(async () => { vi.advanceTimersByTime(200); });
    input.onPreview.mockClear();
    ui.rerender(<RecipeZoneControls {...input} active={false} />);
    expect(input.onPreview).toHaveBeenCalledExactlyOnceWith(null);
    expect(angle.isConnected).toBe(true);
    input.onPreview.mockClear();
    await act(async () => { vi.advanceTimersByTime(500); });
    expect(input.onPreview).not.toHaveBeenCalled();
    ui.rerender(<RecipeZoneControls {...input} />);
    expect(screen.getByRole('spinbutton', { name: '配方朝向' })).toBe(angle);
    expect(angle.value).toBe('135');
    expect(input.onApply).not.toHaveBeenCalled();
  });

  it.each(['hide', 'hide-and-show', 'unmount', 'cancel'] as const)('%s 后 catalog 迟到不得回写', async transition => {
    vi.useFakeTimers();
    const pending = Promise.withResolvers<Awaited<ReturnType<typeof loadRecipeCatalog>>>();
    vi.mocked(loadRecipeCatalog).mockReturnValueOnce(pending.promise);
    const input = props();
    const preview = { count: 3, preserved: 0, outside: 0, limited: false };
    const ui = render(<RecipeZoneControls {...input} preview={preview} />);
    fireEvent.change(screen.getByRole('spinbutton', { name: '配方朝向' }), { target: { value: '135' } });
    act(() => { vi.advanceTimersByTime(200); });
    expect(loadRecipeCatalog).toHaveBeenCalledTimes(1);
    if (transition === 'unmount') ui.unmount();
    else if (transition === 'cancel') fireEvent.click(screen.getByRole('button', { name: '取消预览' }));
    else {
      ui.rerender(<RecipeZoneControls {...input} active={false} />);
      if (transition === 'hide-and-show') ui.rerender(<RecipeZoneControls {...input} active />);
    }
    input.onPreview.mockClear();
    await act(async () => { pending.resolve(new Map()); });
    expect(input.onPreview).not.toHaveBeenCalled();
    expect(input.onApply).not.toHaveBeenCalled();
  });

  it('新输入立刻作废上次 catalog，而非等到下一次去抖才失效', async () => {
    vi.useFakeTimers();
    const pending = Promise.withResolvers<Awaited<ReturnType<typeof loadRecipeCatalog>>>();
    vi.mocked(loadRecipeCatalog).mockReturnValueOnce(pending.promise);
    const input = props();
    render(<RecipeZoneControls {...input} />);
    fireEvent.change(screen.getByRole('spinbutton', { name: '配方朝向' }), { target: { value: '125' } });
    act(() => { vi.advanceTimersByTime(200); });
    fireEvent.change(screen.getByRole('spinbutton', { name: '配方朝向' }), { target: { value: '135' } });
    await act(async () => { pending.resolve(new Map()); });
    expect(input.onPreview).not.toHaveBeenCalled();
    await act(async () => { vi.advanceTimersByTime(200); });
    expect(input.onPreview).toHaveBeenCalledTimes(1);
    expect(input.onPreview.mock.calls[0]![0].config.rotationDeg).toBe(135);
  });

  it('去抖中隐藏取消计时器，不发起 catalog', async () => {
    vi.useFakeTimers();
    const input = props();
    const ui = render(<RecipeZoneControls {...input} />);
    fireEvent.change(screen.getByRole('spinbutton', { name: '配方朝向' }), { target: { value: '135' } });
    ui.rerender(<RecipeZoneControls {...input} active={false} />);
    await act(async () => { vi.advanceTimersByTime(500); });
    expect(loadRecipeCatalog).not.toHaveBeenCalled();
    expect(input.onPreview).not.toHaveBeenCalled();
  });

  it.each(['', '-361', '361'])('非法朝向 %s 撤候选并禁用应用', async value => {
    vi.useFakeTimers();
    const input = props();
    render(<RecipeZoneControls {...input} />);
    fireEvent.change(screen.getByRole('spinbutton', { name: '配方朝向' }), { target: { value: '135' } });
    await act(async () => { vi.advanceTimersByTime(200); });
    input.onPreview.mockClear();
    fireEvent.change(screen.getByRole('spinbutton', { name: '配方朝向' }), { target: { value } });
    expect(input.onPreview).toHaveBeenCalledExactlyOnceWith(null);
    expect((screen.getByRole('button', { name: '应用配方' }) as HTMLButtonElement).disabled).toBe(true);
    await act(async () => { vi.advanceTimersByTime(500); });
    expect(input.onPreview).toHaveBeenCalledTimes(1);
    expect(input.onApply).not.toHaveBeenCalled();
  });

  it('错误回执保留，目录失败不写方案，转为手动仍是明确操作', async () => {
    const input = props();
    vi.mocked(loadRecipeCatalog).mockRejectedValueOnce(new Error('catalog offline'));
    render(<RecipeZoneControls {...input} rule={ruleWith(90)} />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '更新配方' })); });
    expect(screen.getByRole('alert').textContent).toBe('配方物料未加载，未改变当前分区。');
    expect(input.onApply).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '转为手动' }));
    expect(input.onDisable).toHaveBeenCalledTimes(1);
  });

  it('只读时 Apply / 转手动均不触发', () => {
    const input = props();
    render(<RecipeZoneControls {...input} rule={ruleWith(90)} disabled />);
    fireEvent.click(screen.getByRole('button', { name: '更新配方' }));
    fireEvent.click(screen.getByRole('button', { name: '转为手动' }));
    expect(input.onApply).not.toHaveBeenCalled();
    expect(input.onDisable).not.toHaveBeenCalled();
    expect(loadRecipeCatalog).not.toHaveBeenCalled();
  });

  it('等待 Apply 目录期间切隐藏再回来，旧请求不得应用，新的明确点击只应用一次', async () => {
    const pending = Promise.withResolvers<Awaited<ReturnType<typeof loadRecipeCatalog>>>();
    vi.mocked(loadRecipeCatalog).mockReturnValueOnce(pending.promise);
    const input = props();
    const ui = render(<RecipeZoneControls {...input} />);
    fireEvent.click(screen.getByRole('button', { name: '应用配方' }));
    expect(screen.getByRole('button', { name: '正在加载物料' })).toBeTruthy();
    ui.rerender(<RecipeZoneControls {...input} active={false} />);
    ui.rerender(<RecipeZoneControls {...input} active />);
    await act(async () => { pending.resolve(new Map()); });
    expect(input.onApply).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '应用配方' })); });
    expect(input.onApply).toHaveBeenCalledTimes(1);
  });

  it('候选件数、保留、越界、上限及配方缺口完整保留；无候选不占状态位置', () => {
    const input = props();
    const ui = render(<RecipeZoneControls {...input} />);
    expect(screen.queryByTestId('recipe-zone-preview')).toBeNull();
    expect(screen.queryByTestId('recipe-zone-preview-gaps')).toBeNull();
    expect(screen.queryByRole('button', { name: '取消预览' })).toBeNull();
    ui.rerender(<RecipeZoneControls {...input} preview={{ count: 500, preserved: 2, outside: 1, limited: true,
      report: { target: 600, actual: 500, capacityLabel: '人数', completion: 'partial', gaps: ['物料缺少 100 件'] } }} />);
    expect(screen.getByTestId('recipe-zone-preview').textContent).toBe('候选 500 件，保留 2 件，1 件在分区外，已达本次排布上限 · 人数 500/600');
    expect(screen.getByTestId('recipe-zone-preview-gaps').textContent).toBe('物料缺少 100 件');
    ui.rerender(<RecipeZoneControls {...input} />);
    expect(screen.queryByTestId('recipe-zone-preview')).toBeNull();
    expect(screen.queryByTestId('recipe-zone-preview-gaps')).toBeNull();
  });
});

describe('个人配方管理整体折叠', () => {
  it('默认隐藏名称/保存/JSON 整块；打开、收起再打开草稿不丢', () => {
    const input = props();
    render(<RecipeZoneControls {...input} />);
    const toggle = screen.getByRole('button', { name: '个人配方管理' });
    const management = document.getElementById(toggle.getAttribute('aria-controls')!);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(management?.hidden).toBe(true);
    expect(screen.queryByRole('textbox', { name: '个人配方名称' })).toBeNull();
    expect(screen.queryByRole('textbox', { name: '个人配方 JSON' })).toBeNull();
    expect(screen.queryByRole('button', { name: '保存为个人配方' })).toBeNull();
    expect(screen.queryByRole('button', { name: '导出个人配方' })).toBeNull();
    expect(management?.contains(screen.getByLabelText('导入个人配方'))).toBe(true);
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(management?.hidden).toBe(false);
    expect(screen.getByRole('button', { name: '保存为个人配方' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '导出个人配方' })).toBeTruthy();
    fireEvent.change(screen.getByRole('textbox', { name: '个人配方名称' }), { target: { value: '我的布置' } });
    fireEvent.change(screen.getByRole('textbox', { name: '个人配方 JSON' }), { target: { value: '{"draft":1}' } });
    fireEvent.click(toggle);
    fireEvent.click(toggle);
    expect((screen.getByRole('textbox', { name: '个人配方名称' }) as HTMLInputElement).value).toBe('我的布置');
    expect((screen.getByRole('textbox', { name: '个人配方 JSON' }) as HTMLTextAreaElement).value).toBe('{"draft":1}');
    expect(input.onApply).not.toHaveBeenCalled();
  });

  it('展开后可保存个人配方、读取和保存 JSON；不应用到分区', () => {
    const input = props();
    render(<RecipeZoneControls {...input} />);
    fireEvent.click(screen.getByRole('button', { name: '个人配方管理' }));
    fireEvent.change(screen.getByRole('textbox', { name: '个人配方名称' }), { target: { value: '我的站立区' } });
    fireEvent.click(screen.getByRole('button', { name: '保存为个人配方' }));
    expect(listPersonalZoneRecipes()).toHaveLength(1);
    expect(listPersonalZoneRecipes()[0]!.label).toBe('我的站立区');
    expect(window.localStorage.getItem(PERSONAL_RECIPE_KEY)).toContain('我的站立区');
    fireEvent.click(screen.getByRole('button', { name: '读取个人配方 JSON' }));
    expect((screen.getByRole('textbox', { name: '个人配方 JSON' }) as HTMLTextAreaElement).value).toContain('我的站立区');
    fireEvent.click(screen.getByRole('button', { name: '保存 JSON 修改' }));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(input.onApply).not.toHaveBeenCalled();
  });

  it('文件超过 1 MB 仍阻止导入，JSON 错误保留明确回执', () => {
    const input = props();
    render(<RecipeZoneControls {...input} />);
    fireEvent.click(screen.getByRole('button', { name: '个人配方管理' }));
    expect(screen.getByText('导入 JSON（最大 1 MB）')).toBeTruthy();
    const file = new File([new Uint8Array(MAX_RECIPE_FILE_BYTES + 1)], 'large.json', { type: 'application/json' });
    fireEvent.change(screen.getByLabelText('导入个人配方'), { target: { files: [file] } });
    expect(screen.getByRole('alert').textContent).toBe('配方文件不能超过 1 MB。');
    expect(window.localStorage.getItem(PERSONAL_RECIPE_KEY)).toBeNull();
    fireEvent.change(screen.getByRole('textbox', { name: '个人配方 JSON' }), { target: { value: '{invalid' } });
    fireEvent.click(screen.getByRole('button', { name: '保存 JSON 修改' }));
    expect(screen.getByRole('alert').textContent).toBe('配方 JSON 无法读取。');
    expect(input.onApply).not.toHaveBeenCalled();
  });
});

describe('配方控件与规则同步', () => {
  it('撤销 / 重做只改朝向时，控件显示的是同一版规则的真值', () => {
    const props = { zoneName: '站立观演', onApply: vi.fn(), onDisable: vi.fn() };
    const ui = render(<RecipeZoneControls {...props} rule={ruleWith(270)} />);
    expect((screen.getByRole('spinbutton', { name: '配方朝向' }) as HTMLInputElement).value).toBe('270');
    ui.rerender(<RecipeZoneControls {...props} rule={ruleWith(90)} />);
    expect((screen.getByRole('spinbutton', { name: '配方朝向' }) as HTMLInputElement).value).toBe('90');
  });

  it('换了配方就是换了规则：用途与参数跟着换', () => {
    const props = { zoneName: '餐饮摊位', onApply: vi.fn(), onDisable: vi.fn() };
    const ui = render(<RecipeZoneControls {...props} rule={ruleWith(270)} />);
    ui.rerender(<RecipeZoneControls {...props} rule={createRecipeZoneRule({ id: 'zone-booths', version: 1, params: { count: 20 }, seed: 0 }, {}, 270)} />);
    expect(screen.getByRole('button', { name: '用途：摊位' })).toBeTruthy();
  });
});

describe('用途浮层（三列俯视小图）', () => {
  it('贴边浮层三列展示：当前项高亮、带俯视小图，选完收起并把焦点还给入口', () => {
    const input = props();
    render(<RecipeZoneControls {...input} />);
    const trigger = screen.getByRole('button', { name: '用途：站立观演' });
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(trigger.querySelector('svg.sc-purpose-thumb.is-trigger')).toBeTruthy();
    fireEvent.click(trigger);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    const grid = screen.getByRole('listbox', { name: '分区配方' });
    expect(grid.className).toBe('sc-purpose-grid');
    expect(screen.getByRole('dialog', { name: '选择用途' })).toBeTruthy();
    const options = screen.getAllByRole('option');
    expect(options.length).toBeGreaterThan(50);
    expect(options.every(option => option.querySelector('svg.sc-purpose-thumb'))).toBe(true);
    const selected = screen.getByRole('option', { name: '站立观演' });
    expect(selected.getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('option', { name: '摊位' }).getAttribute('aria-selected')).toBe('false');
    fireEvent.click(screen.getByRole('option', { name: '摊位' }));
    expect(screen.queryByRole('dialog', { name: '选择用途' })).toBeNull();
    expect(screen.getByRole('button', { name: '用途：摊位' })).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: '用途：摊位' }));
    expect(input.onApply).not.toHaveBeenCalled();
  });

  it('搜索按名称与别名过滤；Esc 收起浮层且不写方案', () => {
    const input = props();
    render(<RecipeZoneControls {...input} />);
    fireEvent.click(screen.getByRole('button', { name: '用途：站立观演' }));
    const search = screen.getByRole('searchbox', { name: '搜索用途' });
    expect(document.activeElement).toBe(search);
    fireEvent.change(search, { target: { value: '市集' } });
    const labels = screen.getAllByRole('option').map(option => option.getAttribute('aria-label'));
    expect(labels).toContain('摊位');
    expect(labels).not.toContain('签到接待');
    fireEvent.change(search, { target: { value: '不存在的用途' } });
    expect(screen.queryAllByRole('option')).toHaveLength(0);
    expect(screen.getByRole('status').textContent).toBe('没有匹配的用途');
    fireEvent.keyDown(search, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: '选择用途' })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: '用途：站立观演' }));
    expect(input.onApply).not.toHaveBeenCalled();
    expect(input.onPreview).not.toHaveBeenCalled();
  });

  it('搜索框回车选第一条；列表里方向键移动焦点，回车/空格交给选项自身', () => {
    const input = props();
    render(<RecipeZoneControls {...input} />);
    const trigger = screen.getByRole('button', { name: '用途：站立观演' });
    fireEvent.click(trigger);
    const search = screen.getByRole('searchbox', { name: '搜索用途' });
    fireEvent.change(search, { target: { value: '摊位' } });
    fireEvent.keyDown(search, { key: 'Enter' });
    expect(screen.queryByRole('dialog', { name: '选择用途' })).toBeNull();
    expect(screen.getByRole('button', { name: '用途：摊位' })).toBeTruthy();
    fireEvent.click(trigger);
    fireEvent.keyDown(screen.getByRole('listbox', { name: '分区配方' }), { key: 'ArrowDown' });
    expect(document.activeElement?.getAttribute('role')).toBe('option');
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(document.activeElement).toBe(trigger);
  });
});
