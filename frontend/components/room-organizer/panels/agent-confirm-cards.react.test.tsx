// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { VenueConfirmCard, RouteConfirmCard, ZoneConfirmCard } from './agent-confirm-cards';

// globals 未开启时 Testing Library 不会自动卸载上一用例的 DOM，渲染次数一多就会串页。
afterEach(cleanup);

/**
 * 2026-11-28 用户：「这个还是可以服从123的逻辑啊」——卡片上的 1/2 与地图上的钉必须是同一个序号，
 * 所以点选预览时要把下标一并交出去。
 */
describe('VenueConfirmCard 预览时带上列表序号', () => {
  const place = (name: string, lng: number) => ({ id: name, name, address: '某路 1 号', lng, lat: 30 });
  const state = {
    query: '青山湖水上森林',
    candidates: [place('甲场地', 120.01), place('乙场地', 120.02), place('丙场地', 120.03)],
    loading: false,
    picking: null,
  };

  it('点第 2 条，预览拿到 index=1', () => {
    const onPreview = vi.fn();
    render(<VenueConfirmCard state={state} onPick={vi.fn()} onPreview={onPreview} onDismiss={vi.fn()} />);
    fireEvent.click(screen.getByText('2. 乙场地'));
    expect(onPreview).toHaveBeenCalledWith(expect.objectContaining({ name: '乙场地' }), 1);
  });

  it('点第 1 条拿 index=0（0 是真值，不能被当成「没给」）', () => {
    const onPreview = vi.fn();
    render(<VenueConfirmCard state={state} onPick={vi.fn()} onPreview={onPreview} onDismiss={vi.fn()} />);
    fireEvent.click(screen.getByText('1. 甲场地'));
    expect(onPreview).toHaveBeenCalledWith(expect.objectContaining({ name: '甲场地' }), 0);
  });
});

/**
 * 2026-11-30：同一句「虚线是预览，应用后变实线，Ctrl+Z 可整批撤销」曾在两张卡里逐字重复。
 * 按位置钉住：撤销事实必须留一句；同一句只在一张卡上出现，不再带键位说明；两卡不得逐字照抄。
 */
describe('提案确认卡的撤销事实只留一句（§九）', () => {
  it('流线卡保留可撤销事实，不带 Ctrl+Z 键位说明', () => {
    render(<RouteConfirmCard summary={{ pedestrian: 3, vehicle: 1, service: 1, entrances: 2 }} routes={5} busy={false} onConfirm={vi.fn()} onDismiss={vi.fn()} />);
    expect(screen.getByText(/应用后可整批撤销/)).toBeTruthy();
    expect(screen.queryByText(/Ctrl\+Z/)).toBeNull();
  });

  it('分区卡保留可撤销事实，但不照抄流线卡同一句', () => {
    const proposal = { summary: { zones: 4, facilities: 12 }, zones: [] } as unknown as Parameters<typeof ZoneConfirmCard>[0]['proposal'];
    render(<ZoneConfirmCard proposal={proposal} busy={false} onConfirm={vi.fn()} onDismiss={vi.fn()} />);
    expect(screen.getByText(/应用后写入画布，可整批撤销/)).toBeTruthy();
    expect(screen.queryByText(/应用后可整批撤销/)).toBeNull();
    expect(screen.queryByText(/Ctrl\+Z/)).toBeNull();
  });
});

describe('VenueConfirmCard 失败态（T1-a）', () => {
  const emptyState = { query: '西湖草坪婚礼', candidates: [], loading: false, picking: null };

  it('没候选时只保留现状与下一步', () => {
    render(<VenueConfirmCard state={emptyState} onPick={vi.fn()} onDismiss={vi.fn()} />);

    expect(screen.getByText(/没搜到匹配「西湖草坪婚礼」的场地/)).toBeTruthy();
    expect(screen.getByText(/当前方案没有改动/)).toBeTruthy();
    expect(screen.getByText('补充城市、地址重试，也可手动圈画。')).toBeTruthy();
    expect(document.querySelector('.ap-lead-body')).toBeNull();
    // 旧的「换个说法再说一句」式甩锅文案不再出现
    expect(screen.queryByText(/换个说法再说一句/)).toBeNull();
  });

  it('没候选时给地图手动圈画入口，不用用户自己找右栏', () => {
    const onManual = vi.fn();
    render(<VenueConfirmCard state={emptyState} onPick={vi.fn()} onDismiss={vi.fn()} onManual={onManual} />);
    screen.getByRole('button', { name: '在地图上手动圈画' }).click();
    expect(onManual).toHaveBeenCalledOnce();
  });

  it('有候选时拒绝按钮不要求用户改说法', () => {
    const state = {
      query: '西湖草坪婚礼',
      candidates: [{ id: 'p1', name: '示例草坪', address: '杭州' }],
      loading: false,
      picking: null,
    } as unknown as Parameters<typeof VenueConfirmCard>[0]['state'];
    render(<VenueConfirmCard state={state} onPick={vi.fn()} onDismiss={vi.fn()} />);

    expect(screen.getByText('都不合适，按条件再找')).toBeTruthy();
    expect(screen.queryByText('都不是，换个说法')).toBeNull();
  });
});

/**
 * 幕景Agent Test B 步（2026-11-22，用户截图 A3）：新会话一次都没确认过场地/边界/分区，
 * 卡片却写「已确认的场地、边界和分区都原样保留」。按位置钉住：
 * 没有 scopeConfirmed 时该位置不渲染「已确认」，也不给「先按当前场地往下做」。
 */
describe('VenueConfirmCard 无候选时按实际状态说话', () => {
  const emptyState = { query: '临安青山湖水上森林', candidates: [], loading: false, picking: null };

  it('一次都没确认过：不说「已确认」，不给「先按当前场地往下做」', () => {
    render(<VenueConfirmCard state={emptyState} onPick={vi.fn()} onDismiss={vi.fn()} />);

    expect(screen.queryByText(/已确认的场地、边界和分区/)).toBeNull();
    expect(screen.queryByText(/可继续当前方案/)).toBeNull();
    expect(screen.getByText('没搜到匹配「临安青山湖水上森林」的场地。当前方案没有改动。')).toBeTruthy();
  });

  it('确实确认过：保留已确认内容未改动与继续当前方案的事实', () => {
    render(<VenueConfirmCard state={emptyState} scopeConfirmed onPick={vi.fn()} onDismiss={vi.fn()} />);

    expect(screen.getByText(/已确认的场地、边界和分区未改动/)).toBeTruthy();
    expect(screen.getByText(/可继续当前方案/)).toBeTruthy();
  });

  it('检索失败与没搜到分开说：失败时不承认「没这个场地」', () => {
    render(<VenueConfirmCard state={{ ...emptyState, failed: true }} onPick={vi.fn()} onDismiss={vi.fn()} />);

    expect(screen.getByText('检索「临安青山湖水上森林」暂时失败。当前方案没有改动。')).toBeTruthy();
    expect(screen.getByText('补充城市、地址重试，也可手动圈画。')).toBeTruthy();
    // 失败状态下不得说成「没搜到」
    expect(screen.queryByText(/没搜到匹配/)).toBeNull();
  });
});
