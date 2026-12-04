/**
 * 评审钉跨设备读写护栏（2026-12-05 第十六批）。
 *
 * 为什么补：分享链接自带方案快照，评审钉走 Supabase RPC 跨设备同步——这条链坏了
 * 用户看到的是「钉丢了」或「处理状态没同步」，属于会误导人且丢资料的失败。零测试。
 * 护栏覆盖三件事：
 * - 没配公开 Supabase 配置时必须如实返回 disabled（调用方回落本机 localStorage），
 *   绝不能拿空配置去打接口；
 * - 行 → 钉的字段映射（body→text、item_id→itemId、pin_offset→offset、author null→undefined）；
 * - 失败分三档（disabled / bad-response / network），不能把异常吞成「成功但空」。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  appendReviewPinCloud,
  listReviewPinsCloud,
  setReviewPinStatusCloud,
} from './review-pins-cloud';
import type { ReviewPin } from '../room-organizer/lib/review-pins';

const mocks = vi.hoisted(() => ({ getBackendConfig: vi.fn() }));

vi.mock('@/lib/backend-session', () => ({ getBackendConfig: mocks.getBackendConfig }));

const fetchMock = vi.fn();

function configured() {
  mocks.getBackendConfig.mockReturnValue({
    url: 'https://example.supabase.co',
    anonKey: 'anon-key',
    error: null,
  });
}

function respondOk(value: unknown) {
  fetchMock.mockResolvedValue({ ok: true, json: async () => value });
}

function lastRequest() {
  const [url, init] = fetchMock.mock.calls.at(-1) as [string, RequestInit];
  return { url, init, body: JSON.parse(String(init.body)) as Record<string, unknown> };
}

const row = {
  id: 'pin-1',
  share_key: 'review-v2:abc',
  floor_id: 'floor-1',
  body: '讲桌挡视线',
  item_id: 'item-9',
  x: 1,
  y: 2,
  z: 3,
  pin_offset: [0.1, 0.2, 0.3] as const,
  camera: { position: [1, 2, 3] as const, target: [0, 0, 0] as const },
  status: 'open' as const,
  author: '甲方',
  created_at: '2026-12-05T00:00:00Z',
};

const pin: ReviewPin = {
  id: 'pin-1',
  text: '讲桌挡视线',
  itemId: 'item-9',
  x: 1,
  y: 2,
  z: 3,
  offset: [0.1, 0.2, 0.3],
  camera: { position: [1, 2, 3], target: [0, 0, 0] },
  status: 'open',
};

beforeEach(() => {
  fetchMock.mockReset();
  mocks.getBackendConfig.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('未配置公开配置时回落本机', () => {
  it.each([
    ['配置报错', { url: '', anonKey: '', error: '请配置 NEXT_PUBLIC_SUPABASE_URL' }],
    ['缺 anon key', { url: 'https://example.supabase.co', anonKey: '', error: null }],
  ])('%s：三个入口都返回 disabled 且不打接口', async (_label, config) => {
    mocks.getBackendConfig.mockReturnValue(config);
    expect(await listReviewPinsCloud('review-v2:abc')).toEqual({ ok: false, reason: 'disabled' });
    expect(await appendReviewPinCloud({ shareKey: 'review-v2:abc', pin, floorId: 'floor-1' }))
      .toEqual({ ok: false, reason: 'disabled' });
    expect(await setReviewPinStatusCloud({ shareKey: 'review-v2:abc', pinId: 'pin-1', status: 'resolved' }))
      .toEqual({ ok: false, reason: 'disabled' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('缺分享版本键时 list / setStatus 直接 disabled，不拿空键打接口', async () => {
    configured();
    expect(await listReviewPinsCloud('')).toEqual({ ok: false, reason: 'disabled' });
    expect(await setReviewPinStatusCloud({ shareKey: '', pinId: 'pin-1', status: 'resolved' }))
      .toEqual({ ok: false, reason: 'disabled' });
    expect(await setReviewPinStatusCloud({ shareKey: 'review-v2:abc', pinId: '', status: 'resolved' }))
      .toEqual({ ok: false, reason: 'disabled' });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('listReviewPinsCloud', () => {
  it('行映射成钉，且请求走公开 anon key', async () => {
    configured();
    respondOk([row]);
    const result = await listReviewPinsCloud('review-v2:abc');
    expect(result).toEqual({
      ok: true,
      value: [{
        id: 'pin-1',
        text: '讲桌挡视线',
        itemId: 'item-9',
        x: 1,
        y: 2,
        z: 3,
        offset: [0.1, 0.2, 0.3],
        camera: row.camera,
        status: 'open',
        floorId: 'floor-1',
        author: '甲方',
        createdAt: '2026-12-05T00:00:00Z',
      }],
    });
    const { url, init, body } = lastRequest();
    expect(url).toBe('https://example.supabase.co/rest/v1/rpc/review_pins_list');
    expect(init.method).toBe('POST');
    expect(init.headers).toEqual({
      apikey: 'anon-key',
      Authorization: 'Bearer anon-key',
      'Content-Type': 'application/json',
    });
    expect(body).toEqual({ p_share_key: 'review-v2:abc' });
  });

  it('可空字段如实透传：钉在地面、无作者', async () => {
    configured();
    respondOk([{ ...row, item_id: null, pin_offset: null, author: null }]);
    const result = await listReviewPinsCloud('review-v2:abc');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value[0].itemId).toBeNull();
    expect(result.value[0].offset).toBeNull();
    expect(result.value[0].author).toBeUndefined();
  });

  it('返回不是数组时报 bad-response，不当成空列表', async () => {
    configured();
    respondOk({ rows: [] });
    expect(await listReviewPinsCloud('review-v2:abc')).toEqual({ ok: false, reason: 'bad-response' });
  });

  it('非 2xx 报 bad-response，网络异常报 network', async () => {
    configured();
    fetchMock.mockResolvedValue({ ok: false, json: async () => ({}) });
    expect(await listReviewPinsCloud('review-v2:abc')).toEqual({ ok: false, reason: 'bad-response' });
    fetchMock.mockRejectedValue(new Error('offline'));
    expect(await listReviewPinsCloud('review-v2:abc')).toEqual({ ok: false, reason: 'network' });
  });
});

describe('appendReviewPinCloud', () => {
  it('请求体逐字段对齐钉与楼层，缺作者写 null', async () => {
    configured();
    respondOk(row);
    const result = await appendReviewPinCloud({ shareKey: 'review-v2:abc', pin, floorId: 'floor-1' });
    expect(result.ok).toBe(true);
    const { url, body } = lastRequest();
    expect(url).toBe('https://example.supabase.co/rest/v1/rpc/review_pins_append');
    expect(body).toEqual({
      p_share_key: 'review-v2:abc',
      p_id: 'pin-1',
      p_floor_id: 'floor-1',
      p_body: '讲桌挡视线',
      p_item_id: 'item-9',
      p_x: 1,
      p_y: 2,
      p_z: 3,
      p_offset: [0.1, 0.2, 0.3],
      p_camera: pin.camera,
      p_author: null,
    });
  });

  it('带作者时原样带上', async () => {
    configured();
    respondOk(row);
    await appendReviewPinCloud({ shareKey: 'review-v2:abc', pin, floorId: 'floor-1', author: '乙方' });
    expect(lastRequest().body.p_author).toBe('乙方');
  });
});

describe('setReviewPinStatusCloud', () => {
  it('成功回传更新后的行', async () => {
    configured();
    respondOk({ ...row, status: 'resolved' });
    const result = await setReviewPinStatusCloud({
      shareKey: 'review-v2:abc',
      pinId: 'pin-1',
      status: 'resolved',
    });
    expect(result).toEqual({ ok: true, value: { ...row, status: 'resolved' } });
    const { url, body } = lastRequest();
    expect(url).toBe('https://example.supabase.co/rest/v1/rpc/review_pins_set_status');
    expect(body).toEqual({ p_share_key: 'review-v2:abc', p_id: 'pin-1', p_status: 'resolved' });
  });

  it('行已不存在（返回 null）也按成功处理，不谎报失败', async () => {
    configured();
    respondOk(null);
    expect(await setReviewPinStatusCloud({
      shareKey: 'review-v2:abc',
      pinId: 'pin-1',
      status: 'resolved',
    })).toEqual({ ok: true, value: null });
  });

  it('非 2xx 报 bad-response', async () => {
    configured();
    fetchMock.mockResolvedValue({ ok: false, json: async () => ({}) });
    expect(await setReviewPinStatusCloud({
      shareKey: 'review-v2:abc',
      pinId: 'pin-1',
      status: 'resolved',
    })).toEqual({ ok: false, reason: 'bad-response' });
  });
});
