// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { RosterCard } from './roster-card';
import type { Roster } from '../../lib/event-roster';

/**
 * 名单卡按位置断言（§九 执行口径）：
 * - 缺座 / 空座 / 缺席三种情况下，该位置出现、且只在真出现时出现；
 * - 每行要么是座号，要么是一个原因标签，不存在沉默的未安排。
 */
function guest(over: Partial<Roster['guests'][number]> & { id: string; name: string }): Roster['guests'][number] {
  return {
    role: '', status: 'registered', statusChangedAt: null, optedOut: false,
    optedOutDeclaredBy: '', optedOutAt: null, plusOnes: null, needsTravel: null,
    dietary: '', accessibility: '', note: '', ...over,
  } as Roster['guests'][number];
}
const roster = (guests: Roster['guests']): Roster => ({ schemaVersion: 1, dataKind: 'unspecified', guests });

describe('RosterCard', () => {
  afterEach(() => cleanup());

  it('空名单只给两句：现状 + 下一步，不渲染座次与对账', () => {
    render(<RosterCard roster={null} seatsSupplied={0} />);
    const card = screen.getByRole('region', { name: '出席名单' });
    expect(card.textContent).toContain('还没有名单。');
    expect(card.textContent).toContain('贴名单后会自动排座。');
    expect(card.querySelector('ul')).toBeNull();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('自动排座：每人一行座号，座够时不印缺座/多座', () => {
    render(<RosterCard roster={roster([guest({ id: 'a', name: '张三' }), guest({ id: 'b', name: '李四' })])} seatsSupplied={2} />);
    const card = screen.getByRole('region', { name: '出席名单' });
    expect(card.textContent).toContain('应到 2 人 · 已排 2 人');
    expect(card.querySelectorAll('[data-seat-state="seated"]')).toHaveLength(2);
    expect(card.textContent).toContain('第 1 席');
    expect(card.textContent).toContain('第 2 席');
    expect(card.textContent).not.toContain('缺');
    expect(card.textContent).not.toContain('多 0 席');
  });

  it('带随行的客人占连续席位，显示区间', () => {
    render(<RosterCard roster={roster([guest({ id: 'a', name: '王五', plusOnes: 1 })])} seatsSupplied={2} />);
    expect(screen.getByRole('region', { name: '出席名单' }).textContent).toContain('第 1–2 席');
  });

  it('座位不够：按原因报缺几席，并点名没位的人', () => {
    render(<RosterCard roster={roster([guest({ id: 'a', name: '张三' }), guest({ id: 'b', name: '李四' })])} seatsSupplied={1} />);
    const card = screen.getByRole('region', { name: '出席名单' });
    expect(card.textContent).toContain('缺 1 席：座位不够（李四）');
    expect(card.querySelectorAll('[data-seat-state="no-seat"]')).toHaveLength(1);
    expect(card.textContent).toContain('缺座');
  });

  it('座位比应到多：报多了几席，不要求减座', () => {
    render(<RosterCard roster={roster([guest({ id: 'a', name: '张三' })])} seatsSupplied={4} />);
    expect(screen.getByRole('region', { name: '出席名单' }).textContent).toContain('多 3 席：座位比应到多');
  });

  it('缺席按原因归组点名，且不占座', () => {
    render(<RosterCard roster={roster([
      guest({ id: 'a', name: '甲', status: 'declined' }),
      guest({ id: 'b', name: '乙', status: 'noShow' }),
      guest({ id: 'c', name: '丙', status: 'waitlisted' }),
      guest({ id: 'd', name: '丁', optedOut: true, status: 'registered' }),
      guest({ id: 'e', name: '戊', status: 'attended' }),
    ])} seatsSupplied={1} />);
    const card = screen.getByRole('region', { name: '出席名单' });
    expect(card.textContent).toContain('已拒绝 1 人：甲');
    expect(card.textContent).toContain('未到场 1 人：乙');
    expect(card.textContent).toContain('候补 1 人：丙');
    expect(card.textContent).toContain('已退出 1 人：丁');
    // 只有到场的那位占座，且没有缺座/多座行
    expect(card.querySelectorAll('[data-seat-state="seated"]')).toHaveLength(1);
    expect(card.textContent).toContain('应到 1 人 · 已排 1 人');
    expect(card.textContent).not.toContain('缺 ');
  });

  it('身份随行显示，不重复名字', () => {
    render(<RosterCard roster={roster([guest({ id: 'a', name: '张三', role: '主桌' })])} seatsSupplied={1} />);
    const row = screen.getByRole('region', { name: '出席名单' }).querySelector('[data-seat-state="seated"]');
    expect(row?.textContent).toBe('张三主桌第 1 席');
  });

  it('对话改座生效：该行标「改」，座位换成新席', () => {
    render(<RosterCard roster={roster([guest({ id: 'a', name: '张三' }), guest({ id: 'b', name: '李四' })])} seatsSupplied={4} assignments={[{ guestId: 'a', seatStart: 4 }]} />);
    const card = screen.getByRole('region', { name: '出席名单' });
    const moved = card.querySelector('[data-manual="true"]');
    expect(moved?.textContent).toContain('第 4 席（改）');
    expect(card.querySelector('.event-roster-conflicts')).toBeNull();
    expect(card.textContent).toContain('已排 2 人');
  });

  it('改不成时按原因说清，不改原席', () => {
    render(<RosterCard roster={roster([guest({ id: 'a', name: '张三' }), guest({ id: 'b', name: '李四' })])} seatsSupplied={4} assignments={[{ guestId: 'a', seatStart: 2 }]} />);
    const card = screen.getByRole('region', { name: '出席名单' });
    expect(screen.getByRole('status').textContent).toContain('张三 改到第 2 席没成：李四 占着');
    const first = card.querySelector('[data-seat-state="seated"]');
    expect(first?.textContent).toContain('第 1 席');
    expect(first?.getAttribute('data-manual')).toBeNull();
  });

  it('没有改座时压根不渲染冲突区', () => {
    render(<RosterCard roster={roster([guest({ id: 'a', name: '张三' })])} seatsSupplied={1} />);
    expect(screen.getByRole('region', { name: '出席名单' }).querySelector('.event-roster-conflicts')).toBeNull();
  });

  it('两人对调生效：两人都标「改」，座位互换，不报冲突', () => {
    render(<RosterCard roster={roster([guest({ id: 'a', name: '张三' }), guest({ id: 'b', name: '李四' })])} seatsSupplied={4} assignments={[{ guestId: 'a', swapWith: 'b' }]} />);
    const card = screen.getByRole('region', { name: '出席名单' });
    const rows = Array.from(card.querySelectorAll('li'));
    expect(rows[0]?.textContent).toContain('第 2 席（改）');
    expect(rows[1]?.textContent).toContain('第 1 席（改）');
    expect(card.querySelector('.event-roster-conflicts')).toBeNull();
  });

  it('对调会压到第三人：成句说清谁占着，两人都不动', () => {
    render(<RosterCard
      roster={roster([
        guest({ id: 'a', name: '张三' }), guest({ id: 'c', name: '赵六' }), guest({ id: 'b', name: '李四', plusOnes: 1 }),
      ])}
      seatsSupplied={4}
      assignments={[{ guestId: 'a', swapWith: 'b' }]}
    />);
    const card = screen.getByRole('region', { name: '出席名单' });
    expect(screen.getByRole('status').textContent).toContain('李四 换到第 1 席没成：赵六 占着');
    const rows = Array.from(card.querySelectorAll('li'));
    expect(rows[0]?.textContent).toContain('第 1 席');
    expect(rows[2]?.textContent).toContain('第 3–4 席');
    expect(card.querySelector('[data-manual="true"]')).toBeNull();
  });

  it('没排到座的人换不了：说清是谁，不只留一句空话', () => {
    render(<RosterCard roster={roster([guest({ id: 'a', name: '张三' }), guest({ id: 'b', name: '李四' })])} seatsSupplied={1} assignments={[{ guestId: 'a', swapWith: 'b' }]} />);
    expect(screen.getByRole('region', { name: '出席名单' }).querySelector('.event-roster-conflicts')?.textContent).toContain('李四 没有座位，换不了');
  });
});
