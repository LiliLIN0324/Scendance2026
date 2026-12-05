// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PlanFacility } from '../../../../supabase/functions/_shared/site-plan';
import { defaultSmartZoneConfig, type SmartZoneRule } from '../lib/smart-zone-layout';
import SmartZoneControls from './smart-zone-controls';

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
afterEach(cleanup);

describe('智能分区控件', () => {
  it('输入保留草稿，点击启用才携带真实物料和参数提交一次', () => {
    const input = props();
    render(<SmartZoneControls {...input} />);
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
    render(<SmartZoneControls {...input} rule={rule} />);
    fireEvent.click(screen.getByRole('button', { name: '展位' }));
    expect(input.onApply).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '更新排布' }));
    expect(input.onApply.mock.calls[0]![0]).toMatchObject({ config: defaultSmartZoneConfig('booths'), managed: rule.managed, excludedSlots: ['0:1'] });
  });

  it('默认选型跟随模式匹配真实椅子或桌子，用户明确选型后保持选择', () => {
    const input = props();
    render(<SmartZoneControls {...input} choices={[table, chair]} />);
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
    const ui = render(<SmartZoneControls {...input} choices={[]} />);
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
    render(<SmartZoneControls {...input} />);
    fireEvent.change(screen.getByRole('spinbutton', { name: '件距（m）' }), { target: { value } });
    const apply = screen.getByRole('button', { name: '启用自动排布' }) as HTMLButtonElement;
    expect(apply.disabled).toBe(true);
    fireEvent.click(apply);
    expect(input.onApply).not.toHaveBeenCalled();
  });

  it('锁层或只读时应用及转为手动都不发回调', () => {
    const input = props();
    render(<SmartZoneControls {...input} rule={ruleFor()} disabled />);
    fireEvent.click(screen.getByRole('button', { name: '更新排布' }));
    fireEvent.click(screen.getByRole('button', { name: '转为手动' }));
    expect(input.onApply).not.toHaveBeenCalled();
    expect(input.onDisable).not.toHaveBeenCalled();
    expect((screen.getByRole('group', { name: '智能分区' }) as HTMLFieldSetElement).disabled).toBe(true);
  });

  it('外部规则变化及撤销会同步草稿，不触发一次额外提交', () => {
    const input = props();
    const ui = render(<SmartZoneControls {...input} rule={ruleFor()} />);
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
    const ui = render(<SmartZoneControls {...input} rule={rule} />);
    fireEvent.change(screen.getByRole('spinbutton', { name: '件距（m）' }), { target: { value: '0.75' } });
    ui.rerender(<SmartZoneControls {...input} rule={{ ...rule, managed: { '0:0': chair } }} count={25} />);
    expect((screen.getByRole('spinbutton', { name: '件距（m）' }) as HTMLInputElement).value).toBe('0.75');
  });

  it('无物料时只显示短空态且禁用启用按钮', () => {
    const input = props();
    render(<SmartZoneControls {...input} choices={[]} />);
    expect(screen.getByTestId('smart-zone-empty').textContent).toBe('没有物料样例。先放置一件物料。');
    expect((screen.getByRole('button', { name: '启用自动排布' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('零件数规则仍能选到原物料并转为手动', () => {
    const input = props();
    render(<SmartZoneControls {...input} choices={[]} rule={ruleFor()} count={0} />);
    expect(screen.queryByTestId('smart-zone-empty')).toBeNull();
    expect((screen.getByRole('combobox', { name: '排布物料' }) as HTMLSelectElement).value).toBe(chair.id);
    expect(screen.getByTestId('smart-zone-count').textContent).toBe('已排 0 件');
    fireEvent.click(screen.getByRole('button', { name: '转为手动' }));
    expect(input.onDisable).toHaveBeenCalledTimes(1);
  });

  it('没有异常条件时状态位置不渲染，异常解除后立即清除', () => {
    const input = props();
    const ui = render(<SmartZoneControls {...input} rule={ruleFor()} />);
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
  render(<SmartZoneControls {...input} choices={[toilet, ride, chair, table]} />);
  const select = screen.getByRole('combobox', { name: '排布物料' }) as HTMLSelectElement;
  expect(select.value).toBe(chair.id);
  fireEvent.click(screen.getByRole('button', { name: '宴会桌' }));
  expect(select.value).toBe(table.id);
});

it('当前模式无匹配物料时先明确选择，不把第一件自动当成桌椅', () => {
  const input = props();
  const toilet = { ...table, id: crypto.randomUUID(), templateId: 'oneplan:scale-fg:portable-toilet', name: '便携厕所' };
  render(<SmartZoneControls {...input} choices={[toilet]} />);
  const select = screen.getByRole('combobox', { name: '排布物料' }) as HTMLSelectElement;
  expect(select.value).toBe('');
  expect((screen.getByRole('button', { name: '启用自动排布' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: '启用自动排布' }));
  expect(input.onApply).not.toHaveBeenCalled();
});
