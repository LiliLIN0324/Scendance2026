import { describe, expect, it } from 'vitest';
import { prepareReadonlyDraftBundle, type DraftImage, type DraftPart, type ReadonlyDraftInputs } from './readonly-draft-bundle';

const captured = <T,>(value: T): DraftPart<T> => ({ status: 'captured', value });
const none: DraftPart<unknown> = { status: 'none' };
const unavailable = (reason: string): DraftPart<unknown> => ({ status: 'unavailable', reason });
const noneImages: DraftPart<readonly DraftImage[]> = { status: 'none' };
const unavailableImages = (reason: string): DraftPart<readonly DraftImage[]> => ({ status: 'unavailable', reason });

function base(overrides: Partial<ReadonlyDraftInputs> = {}): ReadonlyDraftInputs {
  return {
    scope: 'activity-1',
    layout: captured({ width: 8, height: 6 }),
    conversations: none,
    brief: captured({ brief: '讲座', guests: 10 }),
    images: noneImages,
    environment: none,
    calibration: none,
    ...overrides,
  };
}

describe('prepareReadonlyDraftBundle：只读草稿分包，不可表达的部分显式 omission', () => {
  it('可回环部分进 sections，顶层信封带 scope/version', () => {
    const bundle = prepareReadonlyDraftBundle(base());
    const envelope = JSON.parse(bundle.json) as { version: number; scope: string; omissions: string[]; sections: Record<string, { status: string }> };
    expect(envelope.version).toBe(1);
    expect(envelope.scope).toBe('activity-1');
    expect(envelope.sections.layout.status).toBe('captured');
    expect(envelope.sections.brief.status).toBe('captured');
    expect(envelope.omissions[0]).toContain('不是完整备份');
  });

  it('unavailable 部分记下原因进 omission，none 不记 omission', () => {
    const bundle = prepareReadonlyDraftBundle(base({ conversations: unavailable('历史记录已清理') }));
    const envelope = JSON.parse(bundle.json) as { sections: Record<string, { status: string; reason?: string }> };
    expect(envelope.sections.conversations.status).toBe('unavailable');
    expect(envelope.sections.conversations.reason).toBe('历史记录已清理');
    expect(bundle.omissions.some((line) => line.includes('历史记录已清理'))).toBe(true);
    expect(envelope.sections.conversations.status === 'none').toBe(false);
  });

  it('图片合法条目进清单，非法条目剔除并记 omission', () => {
    const good: DraftImage = { id: 'img-1', name: '场地.jpg', blob: new Blob(['x'], { type: 'image/jpeg' }) };
    const bad = { id: 'img-2', name: '坏件', blob: null } as unknown as DraftImage;
    const bundle = prepareReadonlyDraftBundle(base({ images: captured<readonly DraftImage[]>([good, bad]) }));
    expect(bundle.images).toEqual([good]);
    const envelope = JSON.parse(bundle.json) as { sections: { images: { status: string; files?: unknown[] } } };
    expect(envelope.sections.images.status).toBe('separate-downloads');
    expect(bundle.omissions.some((line) => line.includes('部分图片原件未包含'))).toBe(true);
  });

  it('图片 none / unavailable 分别落对应 manifest 状态', () => {
    const noneBundle = prepareReadonlyDraftBundle(base({ images: noneImages }));
    const noneEnv = JSON.parse(noneBundle.json) as { sections: { images: { status: string } } };
    expect(noneEnv.sections.images.status).toBe('none');

    const unavailableBundle = prepareReadonlyDraftBundle(base({ images: unavailableImages('点云未采集') }));
    const unavailEnv = JSON.parse(unavailableBundle.json) as { sections: { images: { status: string; reason?: string } } };
    expect(unavailEnv.sections.images.status).toBe('unavailable');
    expect(unavailEnv.sections.images.reason).toBe('点云未采集');
  });
});
