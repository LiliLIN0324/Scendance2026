// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadSeatRosterDraft } from '../../lib/seat-roster-persist';
import { MemoryStorage } from '../../lib/test-support-memory-storage';
import { clearSeatRoster, getSeatRoster, takeSeatMoveReply } from '../room-organizer/panels/seat-roster-store';
import { RosterIntake } from './roster-intake';

/**
 * 名单入口按位置断言：
 * - 贴名单 + 座位数 → 卡上真排出座次，且快照进 store（发送口才拦得住改座）；
 * - 出错只在对应条件出现（重名 / 座位数空 / 没名单）；
 * - 刷新（store 清空）后从本机草稿接回来；清空后一个都不剩；
 * - 「名单只在这台设备」只在真有名单且确实存下时出现。
 */
function fill(text: string, seats: string): void {
  fireEvent.change(screen.getByLabelText('名单'), { target: { value: text } });
  fireEvent.change(screen.getByLabelText('现场座位数'), { target: { value: seats } });
  fireEvent.click(screen.getByRole('button', { name: /排座/ }));
}

const card = () => screen.getByRole('region', { name: '出席名单' });

describe('RosterIntake', () => {
  let mem: MemoryStorage;
  beforeEach(() => {
    mem = new MemoryStorage();
    vi.stubGlobal('Storage', MemoryStorage);
    vi.stubGlobal('localStorage', mem);
    window.localStorage = mem;
    clearSeatRoster();
  });
  afterEach(() => {
    cleanup();
    clearSeatRoster();
    vi.unstubAllGlobals();
  });

  it('选一个 CSV 文件：姓名回填进输入框，排座后卡上真排出来', async () => {
    render(<RosterIntake projectId="p1" />);
    const file = new File(['姓名,角色\n张三,主宾\n李四,摄像\n'], '嘉宾.csv', { type: 'text/csv' });
    fireEvent.change(screen.getByLabelText('名单文件'), { target: { files: [file] } });
    await waitFor(() => {
      expect((screen.getByLabelText('名单') as HTMLTextAreaElement).value).toBe('张三\t主宾\n李四\t摄像');
    });
    expect(screen.getByRole('status').textContent).toContain('已读入 2 位');
    fireEvent.change(screen.getByLabelText('现场座位数'), { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: /排座/ }));
    expect(card().textContent).toContain('已排 2 人');
  });

  it('文件读不到人时只报错，不把输入框清空', async () => {
    render(<RosterIntake projectId="p1" />);
    const file = new File(['\n'], 'empty.csv', { type: 'text/csv' });
    fireEvent.change(screen.getByLabelText('名单文件'), { target: { files: [file] } });
    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('文件里没有名单');
    });
    expect((screen.getByLabelText('名单') as HTMLTextAreaElement).value).toBe('');
  });

  it('贴 3 人 + 3 座：卡上排出席次，快照进 store', () => {
    render(<RosterIntake projectId="p1" />);
    fill('张三\n李四\n王五', '3');
    expect(card().textContent).toContain('应到 3 人 · 已排 3 人');
    expect(card().textContent).toContain('第 3 席');
    expect(getSeatRoster()?.seatsSupplied).toBe(3);
    expect(getSeatRoster()?.roster.guests.map(guest => guest.name)).toEqual(['张三', '李四', '王五']);
  });

  it('名单到位后对话改座才生效：改座回执出自发送口同一份快照', () => {
    render(<RosterIntake projectId="p1" />);
    fill('张三\n李四', '4');
    let reply: string | null = null;
    act(() => { reply = takeSeatMoveReply('把李四换到第 4 席'); });
    expect(reply).toContain('李四');
    expect(card().querySelector('[data-manual="true"]')?.textContent).toContain('第 4 席（改）');
  });

  it('座位不够时按缺座显示，不假装排满', () => {
    render(<RosterIntake projectId="p1" />);
    fill('张三\n李四\n王五', '2');
    expect(card().textContent).toContain('缺 1 席：座位不够（王五）');
  });

  it('重名只在真重复时报行号，且不落座', () => {
    render(<RosterIntake projectId="p1" />);
    fill('张三\n张三', '2');
    expect(screen.getByRole('alert').textContent).toContain('第 2 行：张三 重复');
    expect(getSeatRoster()).toBeNull();
  });

  it('座位数没填：报一句，不按 0 席排出一份「全部缺座」', () => {
    render(<RosterIntake projectId="p1" />);
    fill('张三', '');
    expect(screen.getByRole('alert').textContent).toContain('请填现场座位数');
    expect(getSeatRoster()).toBeNull();
  });

  it('没名单就点排座：不落一份空名单', () => {
    render(<RosterIntake projectId="p1" />);
    fill('   \n  ', '4');
    expect(screen.getByRole('alert').textContent).toContain('先贴名单');
    expect(getSeatRoster()).toBeNull();
  });

  it('刷新后从本机草稿接回来（store 已空）', () => {
    const view = render(<RosterIntake projectId="p1" />);
    fill('张三\n李四', '2');
    view.unmount();
    clearSeatRoster();
    expect(loadSeatRosterDraft('p1')?.seats).toBe(2);
    render(<RosterIntake projectId="p1" />);
    expect(card().textContent).toContain('应到 2 人 · 已排 2 人');
    expect((screen.getByLabelText('现场座位数') as HTMLInputElement).value).toBe('2');
  });

  it('别的项目读不到这份草稿', () => {
    const view = render(<RosterIntake projectId="p1" />);
    fill('张三', '1');
    view.unmount();
    clearSeatRoster();
    render(<RosterIntake projectId="p2" />);
    expect(card().textContent).toContain('还没有名单。');
    expect(loadSeatRosterDraft('p2')).toBeNull();
  });

  it('清空后卡片回空状态，store 与草稿一起清掉', () => {
    render(<RosterIntake projectId="p1" />);
    fill('张三', '1');
    fireEvent.click(screen.getByRole('button', { name: '清空名单' }));
    expect(card().textContent).toContain('还没有名单。');
    expect(getSeatRoster()).toBeNull();
    expect(loadSeatRosterDraft('p1')).toBeNull();
  });
  it('切项目不沿用名单；切回后恢复原项目及改座', () => {
    const view = render(<RosterIntake projectId="p1" />);
    fill('张三\n李四', '4');
    act(() => { takeSeatMoveReply('把李四换到第 4 席'); });
    view.rerender(<RosterIntake projectId="p2" />);
    expect(getSeatRoster()).toBeNull();
    expect(card().textContent).toContain('还没有名单。');
    expect((screen.getByLabelText('名单') as HTMLTextAreaElement).value).toBe('');
    expect(takeSeatMoveReply('把李四换到第 3 席')).toBeNull();
    fill('王五', '1');
    view.rerender(<RosterIntake projectId="p1" />);
    expect(getSeatRoster()?.roster.guests.map(guest => guest.name)).toEqual(['张三', '李四']);
    expect(screen.getByText('李四').closest('li')?.textContent).toContain('第 4 席');
    expect(card().textContent).not.toContain('王五');
  });

  it('对调与单人改座按顺序显示；刷新保留嘉宾 ID 和最终座次', () => {
    const view = render(<RosterIntake projectId="p1" />);
    fill('张三\n李四', '4');
    const ids = getSeatRoster()?.roster.guests.map(guest => guest.id);
    act(() => { expect(takeSeatMoveReply('把张三和李四换个座')).toContain('张三第 2 席'); });
    expect(screen.getByText('张三').closest('li')?.textContent).toContain('第 2 席');
    expect(screen.getByText('李四').closest('li')?.textContent).toContain('第 1 席');
    act(() => { takeSeatMoveReply('把李四换到第 4 席'); });
    expect(screen.getByText('李四').closest('li')?.textContent).toContain('第 4 席');
    view.unmount();
    clearSeatRoster();
    render(<RosterIntake projectId="p1" />);
    expect(getSeatRoster()?.roster.guests.map(guest => guest.id)).toEqual(ids);
    expect(screen.getByText('张三').closest('li')?.textContent).toContain('第 2 席');
    expect(screen.getByText('李四').closest('li')?.textContent).toContain('第 4 席');
    act(() => { expect(takeSeatMoveReply('把张三换到第 4 席')).toContain('李四'); });
  });

  it('名单只在本机这句话：没名单不说，排好才说一句', () => {
    render(<RosterIntake projectId="p1" />);
    expect(screen.queryByText(/只存在这台设备/)).toBeNull();
    fill('张三\n李四', '2');
    expect(screen.getByText('名单只存在这台设备，换设备或清缓存要重新贴一次。')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '清空名单' }));
    expect(screen.queryByText(/只存在这台设备/)).toBeNull();
  });

  it('改座持久化失败才在名单入口显示数据丢失提示', () => {
    render(<RosterIntake projectId="p1" />);
    fill('张三\n李四', '4');
    expect(screen.queryByRole('status')).toBeNull();
    const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota'); });
    try {
      act(() => { takeSeatMoveReply('把李四换到第 4 席'); });
      expect(screen.getByRole('status').textContent).toContain('刷新后会丢失');
      // 存不下时只说「没保存」，不再说「只在这台设备」（那句话会暗示已经存住了）。
      expect(screen.queryByText(/只存在这台设备/)).toBeNull();
      expect(screen.getByText('李四').closest('li')?.textContent).toContain('第 4 席');
    } finally { write.mockRestore(); }
    act(() => { takeSeatMoveReply('把李四换到第 3 席'); });
    expect(screen.queryByRole('status')).toBeNull();
  });

});
