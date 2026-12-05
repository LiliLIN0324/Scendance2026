// @vitest-environment jsdom
import type { ReactElement } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlanFacility } from '../../../../supabase/functions/_shared/site-plan';
import { createRecipeZoneRule, defaultSmartZoneConfig, type SmartZoneRule } from '../lib/smart-zone-layout';
import { loadRecipeCatalog } from '../lib/event-recipes/registry';
import SmartZoneControls from './smart-zone-controls';

vi.mock('../lib/event-recipes/registry', async importOriginal => ({
  ...await importOriginal<typeof import('../lib/event-recipes/registry')>(),
  loadRecipeCatalog: vi.fn(),
}));

beforeEach(() => {
  window.localStorage.clear();
  vi.mocked(loadRecipeCatalog).mockReset().mockResolvedValue(new Map());
});

function renderArray(element: ReactElement) {
  const ui = render(element);
  fireEvent.click(screen.getByRole('button', { name: '阵列' }));
  return ui;
}

const chair: PlanFacility = {
  id: '11111111-1111-4111-8111-111111111111',
  templateId: 'oneplan:scale-fg:chair',
  name: '活动椅',
  position: { x: 0, y: 0 },
  size: { width: 0.5, depth: 0.6 },
  rotationDeg: 0,
  notes: '',
};
const table: PlanFacility = {
  ...chair,
  id: '22222222-2222-4222-8222-222222222222',
  templateId: 'oneplan:scale-fg:table',
  name: '宴会桌',
  size: { width: 1.8, depth: 1.8 },
  unitPrice: 200,
};
function ruleFor(pattern: 'seating' | 'banquet' | 'booths' = 'seating'): SmartZoneRule {
  return { config: defaultSmartZoneConfig(pattern), prototype: chair, managed: {} };
}
function props() {
  return { zoneName: '主会场', choices: [chair, table], count: 24, onApply: vi.fn(), onDisable: vi.fn() };
}
afterEach(() => { cleanup(); vi.useRealTimers(); });

const recipeRule = () => createRecipeZoneRule({ id: 'zone-standing', version: 1, params: {}, seed: 3 }, { 'recipe:0': chair }, 90, ['recipe:1']);

describe('配方 / 阵列互斥切换', () => {
  it.each([
    [undefined, '配方'],
    [ruleFor(), '阵列'],
    [recipeRule(), '配方'],
  ] as const)('按已应用规则选择默认模式 %#', (rule, mode) => {
    const input = props();
    render(<SmartZoneControls {...input} rule={rule} />);
    expect(screen.getByRole('button', { name: mode }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('group', { name: '布置模式' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^用途：/ }) !== null).toBe(mode === '配方');
    expect(screen.queryByRole('combobox', { name: '排布物料' }) !== null).toBe(mode === '阵列');
    expect(screen.queryByText('智能分区')).toBeNull();
    expect(input.onApply).not.toHaveBeenCalled();
  });

  it('来回切换保留两个分支、个人配方名称及 JSON 草稿，不调用 Apply', () => {
    const input = props();
    render(<SmartZoneControls {...input} />);
    const recipeAngle = screen.getByRole('spinbutton', { name: '配方朝向' }) as HTMLInputElement;
    fireEvent.change(recipeAngle, { target: { value: '135' } });
    fireEvent.click(screen.getByRole('button', { name: '个人配方管理' }));
    fireEvent.change(screen.getByRole('textbox', { name: '个人配方名称' }), { target: { value: '我的草稿' } });
    fireEvent.change(screen.getByRole('textbox', { name: '个人配方 JSON' }), { target: { value: '{"draft":1}' } });
    const arrayButton = screen.getByRole('button', { name: '阵列' });
    fireEvent.click(arrayButton);
    expect(arrayButton.getAttribute('aria-pressed')).toBe('true');
    expect(document.getElementById(arrayButton.getAttribute('aria-controls')!)?.hidden).toBe(false);
    expect(screen.queryByRole('spinbutton', { name: '配方朝向' })).toBeNull();
    expect(recipeAngle.isConnected).toBe(true);
    const gap = screen.getByRole('spinbutton', { name: '件距（m）' }) as HTMLInputElement;
    fireEvent.change(gap, { target: { value: '0.8' } });
    for (const label of ['观众席', '宴会桌', '展位']) {
      const button = screen.getByRole('button', { name: label });
      expect(button.title).toBe(label);
      expect(button.textContent).not.toContain(label);
    }
    fireEvent.click(screen.getByRole('button', { name: '配方' }));
    expect(screen.getByRole('spinbutton', { name: '配方朝向' })).toBe(recipeAngle);
    expect(recipeAngle.value).toBe('135');
    expect((screen.getByRole('textbox', { name: '个人配方名称' }) as HTMLInputElement).value).toBe('我的草稿');
    expect((screen.getByRole('textbox', { name: '个人配方 JSON' }) as HTMLTextAreaElement).value).toBe('{"draft":1}');
    expect(screen.queryByRole('spinbutton', { name: '件距（m）' })).toBeNull();
    fireEvent.click(arrayButton);
    expect(screen.getByRole('spinbutton', { name: '件距（m）' })).toBe(gap);
    expect(gap.value).toBe('0.8');
    expect(input.onApply).not.toHaveBeenCalled();
    expect(input.onDisable).not.toHaveBeenCalled();
  });

  it('配方切到阵列的候选与一次应用均移除配方绑定和排除槽，保留 managed', () => {
    vi.useFakeTimers();
    const input = { ...props(), onPreview: vi.fn() };
    const rule = recipeRule();
    render(<SmartZoneControls {...input} rule={rule} />);
    fireEvent.click(screen.getByRole('button', { name: '阵列' }));
    expect(input.onApply).not.toHaveBeenCalled();
    fireEvent.change(screen.getByRole('spinbutton', { name: '件距（m）' }), { target: { value: '0.8' } });
    act(() => { vi.advanceTimersByTime(200); });
    fireEvent.click(screen.getByRole('button', { name: '更新排布' }));
    expect(input.onApply).toHaveBeenCalledTimes(1);
    const applied = input.onApply.mock.calls[0]![0] as SmartZoneRule;
    expect(applied.config.pattern).toBe('seating');
    expect(applied.config.gapM).toBe(0.8);
    expect(applied).not.toHaveProperty('recipe');
    expect(applied).not.toHaveProperty('excludedSlots');
    expect(applied.managed).toBe(rule.managed);
    expect(input.onPreview).toHaveBeenCalledExactlyOnceWith(applied);
    expect(rule.recipe).toBeDefined();
    expect(rule.excludedSlots).toEqual(['recipe:1']);
  });

  it('切配方撤掉阵列预览；父级 inactive 撤掉候选且不清空草稿', async () => {
    vi.useFakeTimers();
    const input = { ...props(), onPreview: vi.fn() };
    const ui = renderArray(<SmartZoneControls {...input} />);
    fireEvent.change(screen.getByRole('spinbutton', { name: '件距（m）' }), { target: { value: '0.8' } });
    act(() => { vi.advanceTimersByTime(200); });
    input.onPreview.mockClear();
    fireEvent.click(screen.getByRole('button', { name: '配方' }));
    expect(input.onPreview).toHaveBeenCalledExactlyOnceWith(null);
    input.onPreview.mockClear();
    await act(async () => { vi.advanceTimersByTime(500); });
    expect(input.onPreview).not.toHaveBeenCalled();
    fireEvent.change(screen.getByRole('spinbutton', { name: '配方朝向' }), { target: { value: '145' } });
    await act(async () => { vi.advanceTimersByTime(200); });
    expect(input.onPreview.mock.calls.at(-1)?.[0]?.recipe).toBeDefined();
    input.onPreview.mockClear();
    ui.rerender(<SmartZoneControls {...input} active={false} />);
    expect(input.onPreview).toHaveBeenCalledExactlyOnceWith(null);
    input.onPreview.mockClear();
    await act(async () => { vi.advanceTimersByTime(500); });
    expect(input.onPreview).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: '配方' })).toBeNull();
    ui.rerender(<SmartZoneControls {...input} active />);
    expect((screen.getByRole('spinbutton', { name: '配方朝向' }) as HTMLInputElement).value).toBe('145');
    fireEvent.click(screen.getByRole('button', { name: '阵列' }));
    expect((screen.getByRole('spinbutton', { name: '件距（m）' }) as HTMLInputElement).value).toBe('0.8');
    expect(input.onApply).not.toHaveBeenCalled();
  });

  it('父级隐藏已展示阵列时撤掉候选，恢复仍保留未应用输入', () => {
    vi.useFakeTimers();
    const input = { ...props(), onPreview: vi.fn() };
    const ui = renderArray(<SmartZoneControls {...input} />);
    fireEvent.change(screen.getByRole('spinbutton', { name: '件距（m）' }), { target: { value: '0.8' } });
    act(() => { vi.advanceTimersByTime(200); });
    input.onPreview.mockClear();
    ui.rerender(<SmartZoneControls {...input} active={false} />);
    expect(input.onPreview).toHaveBeenCalledExactlyOnceWith(null);
    input.onPreview.mockClear();
    act(() => { vi.advanceTimersByTime(500); });
    expect(input.onPreview).not.toHaveBeenCalled();
    ui.rerender(<SmartZoneControls {...input} active />);
    expect((screen.getByRole('spinbutton', { name: '件距（m）' }) as HTMLInputElement).value).toBe('0.8');
    expect(input.onApply).not.toHaveBeenCalled();
  });

  it('阵列去抖未到期就切页或父级隐藏，不发候选', () => {
    vi.useFakeTimers();
    const input = { ...props(), onPreview: vi.fn() };
    const ui = renderArray(<SmartZoneControls {...input} />);
    fireEvent.change(screen.getByRole('spinbutton', { name: '件距（m）' }), { target: { value: '0.8' } });
    fireEvent.click(screen.getByRole('button', { name: '配方' }));
    act(() => { vi.advanceTimersByTime(500); });
    expect(input.onPreview).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '阵列' }));
    ui.rerender(<SmartZoneControls {...input} active={false} />);
    act(() => { vi.advanceTimersByTime(500); });
    expect(input.onPreview).not.toHaveBeenCalled();
    expect(input.onApply).not.toHaveBeenCalled();
  });

  it.each(['resolve', 'reject'] as const)('配方请求迟到 %s 不覆盖或撤销已显示的阵列预览', async outcome => {
    vi.useFakeTimers();
    const pending = Promise.withResolvers<Awaited<ReturnType<typeof loadRecipeCatalog>>>();
    vi.mocked(loadRecipeCatalog).mockReturnValueOnce(pending.promise);
    const input = { ...props(), onPreview: vi.fn() };
    render(<SmartZoneControls {...input} />);
    fireEvent.change(screen.getByRole('spinbutton', { name: '配方朝向' }), { target: { value: '145' } });
    act(() => { vi.advanceTimersByTime(200); });
    fireEvent.click(screen.getByRole('button', { name: '阵列' }));
    fireEvent.change(screen.getByRole('spinbutton', { name: '件距（m）' }), { target: { value: '0.8' } });
    act(() => { vi.advanceTimersByTime(200); });
    expect(input.onPreview.mock.calls.at(-1)?.[0]?.config.pattern).toBe('seating');
    input.onPreview.mockClear();
    await act(async () => {
      if (outcome === 'resolve') pending.resolve(new Map());
      else pending.reject(new Error('late catalog'));
    });
    expect(input.onPreview).not.toHaveBeenCalled();
    expect(input.onApply).not.toHaveBeenCalled();
  });
});

describe('参数自动预览（C3：只画不落盘）', () => {
  it('参数合法后停手 200 ms 自动出候选；预览不写方案', () => {
    vi.useFakeTimers();
    const input = { ...props(), onPreview: vi.fn() };
    renderArray(<SmartZoneControls {...input} />);
    fireEvent.change(screen.getByRole('spinbutton', { name: '件距（m）' }), { target: { value: '0.25' } });
    expect(input.onPreview).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(200); });
    expect(input.onPreview).toHaveBeenCalledTimes(1);
    const preview = input.onPreview.mock.calls[0]![0] as SmartZoneRule;
    expect(preview.config.gapM).toBe(0.25);
    // 预览不是保存：方案没动。
    expect(input.onApply).not.toHaveBeenCalled();
  });

  it('连续改参只送最后一版：早先那版被作废', () => {
    vi.useFakeTimers();
    const input = { ...props(), onPreview: vi.fn() };
    renderArray(<SmartZoneControls {...input} />);
    fireEvent.change(screen.getByRole('spinbutton', { name: '件距（m）' }), { target: { value: '0.2' } });
    act(() => { vi.advanceTimersByTime(120); });
    fireEvent.change(screen.getByRole('spinbutton', { name: '件距（m）' }), { target: { value: '0.3' } });
    act(() => { vi.advanceTimersByTime(120); });
    fireEvent.change(screen.getByRole('spinbutton', { name: '件距（m）' }), { target: { value: '0.4' } });
    act(() => { vi.advanceTimersByTime(200); });
    expect(input.onPreview).toHaveBeenCalledTimes(1);
    expect((input.onPreview.mock.calls[0]![0] as SmartZoneRule).config.gapM).toBe(0.4);
  });

  it('输入非法（空 / 负号中间态）：撤掉预览，不求解', () => {
    vi.useFakeTimers();
    const input = { ...props(), onPreview: vi.fn() };
    renderArray(<SmartZoneControls {...input} />);
    fireEvent.change(screen.getByRole('spinbutton', { name: '件距（m）' }), { target: { value: '0.25' } });
    act(() => { vi.advanceTimersByTime(200); });
    input.onPreview.mockClear();
    // 清空是输入中间态：不能当成 0，也不该继续求解。
    fireEvent.change(screen.getByRole('spinbutton', { name: '件距（m）' }), { target: { value: '' } });
    expect(input.onPreview).toHaveBeenCalledExactlyOnceWith(null);
    act(() => { vi.advanceTimersByTime(500); });
    expect(input.onPreview).toHaveBeenCalledTimes(1);
  });

  it('取消预览：只撤预览，不写方案', () => {
    vi.useFakeTimers();
    const input = { ...props(), onPreview: vi.fn() };
    const preview = { count: 30, preserved: 1, outside: 0, limited: false };
    renderArray(<SmartZoneControls {...input} preview={preview} />);
    fireEvent.change(screen.getByRole('spinbutton', { name: '件距（m）' }), { target: { value: '0.25' } });
    act(() => { vi.advanceTimersByTime(200); });
    fireEvent.click(screen.getByTestId('smart-zone-preview-cancel'));
    expect(input.onPreview).toHaveBeenLastCalledWith(null);
    expect(input.onApply).not.toHaveBeenCalled();
  });
});

describe('智能分区控件', () => {
  it('输入保留草稿，点击启用才携带真实物料和参数提交一次', () => {
    const input = props();
    renderArray(<SmartZoneControls {...input} />);
    fireEvent.change(screen.getByRole('spinbutton', { name: '件距（m）' }), { target: { value: '0.25' } });
    fireEvent.change(screen.getByRole('combobox', { name: '排布物料' }), { target: { value: table.id } });
    expect(input.onApply).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '启用自动排布' }));
    expect(input.onApply).toHaveBeenCalledTimes(1);
    const applied = input.onApply.mock.calls[0]![0] as SmartZoneRule;
    expect(applied.config.gapM).toBe(0.25);
    expect(applied.prototype).toBe(table);
    expect(applied.prototype?.unitPrice).toBe(200);
  });

  it('模式点击设置对应默认值，应用时保留既有管理清单', () => {
    const input = props();
    const rule = { ...ruleFor(), managed: { '0:0': chair }, excludedSlots: ['0:1'] };
    renderArray(<SmartZoneControls {...input} rule={rule} />);
    fireEvent.click(screen.getByRole('button', { name: '展位' }));
    expect(input.onApply).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '更新排布' }));
    expect(input.onApply.mock.calls[0]![0]).toMatchObject({ config: defaultSmartZoneConfig('booths'), managed: rule.managed, excludedSlots: ['0:1'] });
  });

  it('默认选型跟随模式匹配真实椅子或桌子，用户明确选型后保持选择', () => {
    const input = props();
    renderArray(<SmartZoneControls {...input} choices={[table, chair]} />);
    const select = screen.getByRole('combobox', { name: '排布物料' }) as HTMLSelectElement;
    expect(select.value).toBe(chair.id);
    fireEvent.click(screen.getByRole('button', { name: '宴会桌' }));
    expect(select.value).toBe(table.id);
    fireEvent.change(select, { target: { value: chair.id } });
    fireEvent.click(screen.getByRole('button', { name: '展位' }));
    expect(select.value).toBe(chair.id);
    fireEvent.click(screen.getByRole('button', { name: '启用自动排布' }));
    expect(input.onApply.mock.calls[0]![0].prototype).toBe(chair);
  });

  it('目录异步载入与重建实例ID后不会丢失选择，明确选型仍按模板恢复', () => {
    const input = props();
    const ui = renderArray(<SmartZoneControls {...input} choices={[]} />);
    ui.rerender(<SmartZoneControls {...input} />);
    const select = screen.getByRole('combobox', { name: '排布物料' }) as HTMLSelectElement;
    expect(select.value).toBe(chair.id);
    fireEvent.change(select, { target: { value: table.id } });
    const rebuiltTable = { ...table, id: '33333333-3333-4333-8333-333333333333' };
    ui.rerender(<SmartZoneControls {...input} choices={[chair, rebuiltTable]} />);
    expect(select.value).toBe(rebuiltTable.id);
    fireEvent.click(screen.getByRole('button', { name: '启用自动排布' }));
    expect(input.onApply.mock.calls[0]![0].prototype).toBe(rebuiltTable);
  });

  it.each(['', '-1', '21'])('件距 %s 无效时不能提交', value => {
    const input = props();
    renderArray(<SmartZoneControls {...input} />);
    fireEvent.change(screen.getByRole('spinbutton', { name: '件距（m）' }), { target: { value } });
    const apply = screen.getByRole('button', { name: '启用自动排布' }) as HTMLButtonElement;
    expect(apply.disabled).toBe(true);
    fireEvent.click(apply);
    expect(input.onApply).not.toHaveBeenCalled();
  });

  it('锁层或只读时应用及转为手动都不发回调', () => {
    const input = props();
    renderArray(<SmartZoneControls {...input} rule={ruleFor()} disabled />);
    fireEvent.click(screen.getByRole('button', { name: '更新排布' }));
    fireEvent.click(screen.getByRole('button', { name: '转为手动' }));
    expect(input.onApply).not.toHaveBeenCalled();
    expect(input.onDisable).not.toHaveBeenCalled();
    expect((screen.getByRole('group', { name: '阵列参数' }) as HTMLFieldSetElement).disabled).toBe(true);
  });

  it('外部规则变化及撤销会同步草稿，不触发一次额外提交', () => {
    const input = props();
    const ui = renderArray(<SmartZoneControls {...input} rule={ruleFor()} />);
    fireEvent.change(screen.getByRole('spinbutton', { name: '件距（m）' }), { target: { value: '9' } });
    const restored = ruleFor('banquet');
    restored.config.gapM = 1.2;
    ui.rerender(<SmartZoneControls {...input} rule={restored} />);
    expect((screen.getByRole('spinbutton', { name: '件距（m）' }) as HTMLInputElement).value).toBe('1.2');
    expect(screen.getByRole('button', { name: '宴会桌' }).getAttribute('aria-pressed')).toBe('true');
    expect(input.onApply).not.toHaveBeenCalled();
  });

  it('预览只更新管理清单时不会重置正在编辑的参数', () => {
    const input = props();
    const rule = ruleFor();
    const ui = renderArray(<SmartZoneControls {...input} rule={rule} />);
    fireEvent.change(screen.getByRole('spinbutton', { name: '件距（m）' }), { target: { value: '0.75' } });
    ui.rerender(<SmartZoneControls {...input} rule={{ ...rule, managed: { '0:0': chair } }} count={25} />);
    expect((screen.getByRole('spinbutton', { name: '件距（m）' }) as HTMLInputElement).value).toBe('0.75');
  });

  it('无物料时只显示短空态且禁用启用按钮', () => {
    const input = props();
    renderArray(<SmartZoneControls {...input} choices={[]} />);
    expect(screen.getByTestId('smart-zone-empty').textContent).toBe('没有物料样例。先放置一件物料。');
    expect((screen.getByRole('button', { name: '启用自动排布' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('零件数规则仍能选到原物料并转为手动', () => {
    const input = props();
    renderArray(<SmartZoneControls {...input} choices={[]} rule={ruleFor()} count={0} />);
    expect(screen.queryByTestId('smart-zone-empty')).toBeNull();
    expect((screen.getByRole('combobox', { name: '排布物料' }) as HTMLSelectElement).value).toBe(chair.id);
    expect(screen.getByTestId('smart-zone-count').textContent).toBe('已排 0 件');
    fireEvent.click(screen.getByRole('button', { name: '转为手动' }));
    expect(input.onDisable).toHaveBeenCalledTimes(1);
  });

  it('没有异常条件时状态位置不渲染，异常解除后立即清除', () => {
    const input = props();
    const ui = renderArray(<SmartZoneControls {...input} rule={ruleFor()} />);
    expect(screen.queryByTestId('smart-zone-outside')).toBeNull();
    expect(screen.queryByTestId('smart-zone-limited')).toBeNull();
    ui.rerender(<SmartZoneControls {...input} rule={ruleFor()} outside={2} limited />);
    expect(screen.getByTestId('smart-zone-outside').textContent).toContain('2 件');
    expect(screen.getByTestId('smart-zone-limited')).toBeTruthy();
    ui.rerender(<SmartZoneControls {...input} rule={ruleFor()} outside={0} limited={false} />);
    expect(screen.queryByTestId('smart-zone-outside')).toBeNull();
    expect(screen.queryByTestId('smart-zone-limited')).toBeNull();
  });
});

it('宴会桌不误选portable设施，观众席不误选旋转飞椅', () => {
  const input = props();
  const toilet = { ...table, id: crypto.randomUUID(), templateId: 'oneplan:scale-fg:portable-toilet', name: '便携厕所' };
  const ride = { ...chair, id: crypto.randomUUID(), templateId: 'oneplan:scale-fg:chair-o-planes', name: '旋转飞椅' };
  renderArray(<SmartZoneControls {...input} choices={[toilet, ride, chair, table]} />);
  const select = screen.getByRole('combobox', { name: '排布物料' }) as HTMLSelectElement;
  expect(select.value).toBe(chair.id);
  fireEvent.click(screen.getByRole('button', { name: '宴会桌' }));
  expect(select.value).toBe(table.id);
});

it('当前模式无匹配物料时先明确选择，不把第一件自动当成桌椅', () => {
  const input = props();
  const toilet = { ...table, id: crypto.randomUUID(), templateId: 'oneplan:scale-fg:portable-toilet', name: '便携厕所' };
  renderArray(<SmartZoneControls {...input} choices={[toilet]} />);
  const select = screen.getByRole('combobox', { name: '排布物料' }) as HTMLSelectElement;
  expect(select.value).toBe('');
  expect((screen.getByRole('button', { name: '启用自动排布' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: '启用自动排布' }));
  expect(input.onApply).not.toHaveBeenCalled();
});
