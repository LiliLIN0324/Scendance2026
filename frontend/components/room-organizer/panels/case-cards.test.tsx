// @vitest-environment jsdom
/**
 * 经典案例卡护栏（2026-12-05 第二十三批）。
 *
 * 为什么补：卡上唯一的交互是「点开这一案」，而 `buildPlan()` 会过一遍 schema、44 案不便宜——
 * 注释写明「挂载时算一次，不值得每次渲染重算」。这里钉三件会真出问题的事：
 * ① 点一下必须把**这一案**交给 `onOpen`（传错案等于打开别的方案）；
 * ② `buildPlan` 每案只算一次、重渲染不重算（依赖是 cases 引用）；
 * ③ 提示与读屏名要带上中英文名与地点口径备注，缺项不许留「 · 」悬空。
 */
import { fireEvent, render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SitePlanData } from '../../../../supabase/functions/_shared/site-plan';

const { buildPlan, DEFAULT_CASES, thumbPlans } = vi.hoisted(() => {
  const buildPlan = vi.fn();
  const thumbPlans: unknown[] = [];
  const makeCase = (init: {
    id: string;
    title: string;
    titleEn?: string;
    category: string;
    region: string;
    locationNote?: string;
  }) => ({
    id: init.id,
    title: init.title,
    ...(init.titleEn !== undefined ? { titleEn: init.titleEn } : {}),
    category: init.category,
    region: init.region,
    refImage: `${init.id}.png`,
    refLink: `https://example.com/${init.id}`,
    ...(init.locationNote !== undefined ? { locationNote: init.locationNote } : {}),
    buildPlan,
  });
  const DEFAULT_CASES = [
    makeCase({ id: 'default-a', title: '默认案甲', category: '音乐节', region: '英国' }),
    makeCase({ id: 'default-b', title: '默认案乙', category: '市集', region: '中国' }),
  ];
  return { buildPlan, DEFAULT_CASES, thumbPlans };
});

vi.mock('../lib/replica-cases', () => ({ REPLICA_CASES: DEFAULT_CASES }));
vi.mock('./case-thumb', () => ({
  CaseThumb: ({ plan }: { plan: unknown }) => {
    thumbPlans.push(plan);
    return <span data-testid="case-thumb" />;
  },
}));

const { CaseCards } = await import('./case-cards');

type CaseInit = {
  id: string;
  title: string;
  titleEn?: string;
  category: string;
  region: string;
  locationNote?: string;
};

function makeCase(init: CaseInit) {
  return {
    id: init.id,
    title: init.title,
    ...(init.titleEn !== undefined ? { titleEn: init.titleEn } : {}),
    category: init.category,
    region: init.region,
    refImage: `${init.id}.png`,
    refLink: `https://example.com/${init.id}`,
    ...(init.locationNote !== undefined ? { locationNote: init.locationNote } : {}),
    buildPlan,
  };
}

const PLAN = { planId: 'plan-from-build' } as unknown as SitePlanData;

beforeEach(() => {
  buildPlan.mockReset();
  buildPlan.mockReturnValue(PLAN);
  thumbPlans.length = 0;
});

describe('CaseCards 经典案例卡', () => {
  it('不传 cases 时用默认案例库', () => {
    const { container } = render(<CaseCards onOpen={() => {}} />);
    expect(container.querySelectorAll('li')).toHaveLength(DEFAULT_CASES.length);
    expect(container.textContent).toContain('默认案甲');
    expect(container.textContent).toContain('默认案乙');
  });

  it('空数组渲染一个空列表，不建任何方案', () => {
    const { container } = render(<CaseCards cases={[]} onOpen={() => {}} />);
    expect(container.querySelector('ul')?.className).toBe('sc-space-samples sc-space-cases');
    expect(container.querySelectorAll('li')).toHaveLength(0);
    expect(buildPlan).not.toHaveBeenCalled();
  });

  it('每案一张卡，顺序按传入，卡片是 button[type=button]', () => {
    const cases = [
      makeCase({ id: 'a', title: '甲案', category: '音乐节', region: '英国' }),
      makeCase({ id: 'b', title: '乙案', category: '市集', region: '中国' }),
    ];
    const { container } = render(<CaseCards cases={cases} onOpen={() => {}} />);
    const buttons = Array.from(container.querySelectorAll('li > button'));
    expect(buttons).toHaveLength(2);
    expect(buttons.map(node => node.getAttribute('type'))).toEqual(['button', 'button']);
    expect(buttons.map(node => node.className)).toEqual(['sc-space-sample', 'sc-space-sample']);
    expect(buttons.map(node => node.querySelector('strong')?.textContent)).toEqual(['甲案', '乙案']);
  });

  it('卡面一行元信息是「分类 · 区域」，且排在案名之后', () => {
    const { container } = render(
      <CaseCards cases={[makeCase({ id: 'a', title: '甲案', category: '音乐节', region: '英国' })]} onOpen={() => {}} />,
    );
    const button = container.querySelector('li > button') as HTMLElement;
    const meta = button.lastElementChild as HTMLElement;
    expect(meta.tagName).toBe('SPAN');
    expect(meta.textContent).toBe('音乐节 · 英国');
    expect(button.querySelector('strong')?.textContent).toBe('甲案');
  });

  it('提示串起中英文名与地点口径备注；缺项不留悬空的「 · 」', () => {
    const { container } = render(
      <CaseCards cases={[
        makeCase({ id: 'a', title: '甲案', titleEn: 'Case A', category: '音乐节', region: '英国', locationNote: '镇级口径' }),
        makeCase({ id: 'b', title: '乙案', category: '市集', region: '中国' }),
        makeCase({ id: 'c', title: '丙案', titleEn: '', category: '市集', region: '中国', locationNote: '' }),
      ]} onOpen={() => {}} />,
    );
    expect(Array.from(container.querySelectorAll('li > button')).map(node => node.getAttribute('title'))).toEqual([
      '甲案 · Case A · 镇级口径',
      '乙案',
      '丙案',
    ]);
  });

  it('读屏名写清「打开经典案例 + 案名」', () => {
    const { container } = render(
      <CaseCards cases={[makeCase({ id: 'a', title: '甲案', category: '音乐节', region: '英国' })]} onOpen={() => {}} />,
    );
    expect(container.querySelector('li > button')?.getAttribute('aria-label')).toBe('打开经典案例 甲案');
  });

  it('点哪张卡就把哪一案交给 onOpen（同一对象，不是方案）', () => {
    const onOpen = vi.fn();
    const cases = [
      makeCase({ id: 'a', title: '甲案', category: '音乐节', region: '英国' }),
      makeCase({ id: 'b', title: '乙案', category: '市集', region: '中国' }),
    ];
    const { container } = render(<CaseCards cases={cases} onOpen={onOpen} />);
    const buttons = Array.from(container.querySelectorAll('li > button'));
    fireEvent.click(buttons[1]);
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen.mock.calls[0][0]).toBe(cases[1]);
    expect(onOpen.mock.calls[0][0]).not.toBe(PLAN);
  });

  it('缩略图画的是这一案 buildPlan() 出来的方案', () => {
    render(<CaseCards cases={[makeCase({ id: 'a', title: '甲案', category: '音乐节', region: '英国' })]} onOpen={() => {}} />);
    expect(buildPlan).toHaveBeenCalledTimes(1);
    expect(thumbPlans).toEqual([PLAN]);
  });

  it('每案只算一次方案：同一个 cases 引用重渲染不重算', () => {
    const cases = [
      makeCase({ id: 'a', title: '甲案', category: '音乐节', region: '英国' }),
      makeCase({ id: 'b', title: '乙案', category: '市集', region: '中国' }),
    ];
    const { rerender } = render(<CaseCards cases={cases} onOpen={() => {}} />);
    expect(buildPlan).toHaveBeenCalledTimes(2);
    rerender(<CaseCards cases={cases} onOpen={() => {}} />);
    rerender(<CaseCards cases={cases} onOpen={() => {}} />);
    expect(buildPlan).toHaveBeenCalledTimes(2);
  });

  it('换了 cases 引用就重算（依赖是引用，不是内容）', () => {
    const first = [makeCase({ id: 'a', title: '甲案', category: '音乐节', region: '英国' })];
    const { rerender } = render(<CaseCards cases={first} onOpen={() => {}} />);
    expect(buildPlan).toHaveBeenCalledTimes(1);
    rerender(<CaseCards cases={[...first]} onOpen={() => {}} />);
    expect(buildPlan).toHaveBeenCalledTimes(2);
  });
});
