import { describe, expect, it } from 'vitest';
import { inspectRestoreStartup } from './restore-startup';

function storage(raw: string | null): Storage {
  return { getItem: () => raw } as unknown as Storage;
}

const pendingMarker = JSON.stringify({ version: 1, id: 'restore-1' });
const completedMarker = JSON.stringify({
  version: 1,
  id: 'restore-1',
  state: 'completed',
  direction: 'apply',
  digest: 'a'.repeat(64),
});

describe('inspectRestoreStartup 启动前置状态映射', () => {
  it('无标记时 ready', () => {
    expect(inspectRestoreStartup(() => storage(null))).toEqual({ status: 'ready' });
  });

  it('pending 标记阻断为 pending', () => {
    expect(inspectRestoreStartup(() => storage(pendingMarker))).toEqual({ status: 'blocked', reason: 'pending' });
  });

  it('completed 标记阻断为 completed', () => {
    expect(inspectRestoreStartup(() => storage(completedMarker))).toEqual({ status: 'blocked', reason: 'completed' });
  });

  it('拿不到存储或读取抛错均为 unreadable', () => {
    expect(inspectRestoreStartup(() => null)).toEqual({ status: 'blocked', reason: 'unreadable' });
    const failing = { getItem: () => { throw new Error('blocked'); } } as unknown as Storage;
    expect(inspectRestoreStartup(() => failing)).toEqual({ status: 'blocked', reason: 'unreadable' });
  });
});
