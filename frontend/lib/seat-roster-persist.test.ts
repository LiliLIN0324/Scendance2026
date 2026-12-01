import { describe, expect, it } from 'vitest';
import { MemoryStorage } from './test-support-memory-storage';
import { buildRoster } from './seat-roster-input';
import { loadSeatRosterDraft, saveSeatRosterDraft, seatRosterKey } from './seat-roster-persist';

const roster = buildRoster([{ name: '张三', role: '' }, { name: '李四', role: '' }]);
const [first, second] = roster.guests.map(guest => guest.id);
describe('seat roster persistence', () => {
  it('兼容已有 text/seats 草稿', () => {
    const storage = new MemoryStorage();
    storage.setItem(seatRosterKey('p1'), JSON.stringify({ text: '张三', seats: 2 }));
    expect(loadSeatRosterDraft('p1', storage)).toEqual({ text: '张三', seats: 2 });
    expect(loadSeatRosterDraft('p2', storage)).toBeNull();
  });
  it('保留完整名单 ID 和混合改座顺序', () => {
    const storage = new MemoryStorage();
    const draft = { text: '张三\n李四', seats: 4, roster, changes: [{ guestId: first!, swapWith: second! }, { guestId: second!, seatStart: 4 }] };
    expect(saveSeatRosterDraft('p1', draft, storage)).toBe(true);
    expect(loadSeatRosterDraft('p1', storage)).toEqual(draft);
  });
  it.each([
    [{ guestId: 'unknown', seatStart: 3 }],
    [{ guestId: first!, seatStart: 8 }],
    [{ guestId: first!, swapWith: first! }],
    [{ guestId: first!, seatStart: 2 }],
  ])('损坏或不可重放的改座不恢复：%j', (...changes) => {
    const storage = new MemoryStorage();
    storage.setItem(seatRosterKey('p1'), JSON.stringify({ text: '张三\n李四', seats: 4, roster, changes }));
    expect(loadSeatRosterDraft('p1', storage)).toBeNull();
  });
  it('超限草稿不截断后谎报已保存', () => {
    const storage = new MemoryStorage();
    expect(saveSeatRosterDraft('p1', { text: '张三', seats: 100001 }, storage)).toBe(false);
    expect(loadSeatRosterDraft('p1', storage)).toBeNull();
  });
});
