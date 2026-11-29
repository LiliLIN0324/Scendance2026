// @vitest-environment jsdom
// 真实通道下，支付请求是否按登录态携带 Authorization；未登录/取不到 token 不带。
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const fetchMock = vi.fn<typeof fetch>();

async function loadClient() {
  vi.resetModules();
  return await import('./client');
}

function okResponse(body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
}

beforeEach(() => {
  process.env.NEXT_PUBLIC_PAY_API_BASE = 'http://pay.local';
  process.env.NEXT_PUBLIC_PAY_PROVIDER = 'aichashou';
  process.env.NEXT_PUBLIC_PAY_MOCK = '';
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  window.localStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.NEXT_PUBLIC_PAY_API_BASE;
  delete process.env.NEXT_PUBLIC_PAY_PROVIDER;
  delete process.env.NEXT_PUBLIC_PAY_MOCK;
});

it('有登录 token 时，权益请求头附带 Bearer', async () => {
  const client = await loadClient();
  client.registerPayIdentity({ id: 'u-1' }, async () => 'access-abc');
  fetchMock.mockResolvedValue(okResponse({ provider: 'aichashou', entitlement: { access: 'purchase_required' }, mode: 'live' }));

  await client.fetchEntitlement('membership');
  const [, init] = fetchMock.mock.calls[0];
  expect(init?.headers).toMatchObject({ authorization: 'Bearer access-abc' });
});

it('token 取不到（返回 null）时不带 authorization', async () => {
  const client = await loadClient();
  client.registerPayIdentity({ id: 'u-1' }, async () => null);
  fetchMock.mockResolvedValue(okResponse({ provider: 'aichashou', entitlement: { access: 'purchase_required' }, mode: 'live' }));

  await client.fetchEntitlement('membership');
  const [, init] = fetchMock.mock.calls[0];
  expect(init?.headers ?? {}).not.toHaveProperty('authorization');
});

it('未注册 token 回调时不带 authorization', async () => {
  const client = await loadClient();
  fetchMock.mockResolvedValue(okResponse({ provider: 'aichashou', entitlement: { access: 'purchase_required' }, mode: 'live' }));

  await client.fetchEntitlement('membership');
  const [, init] = fetchMock.mock.calls[0];
  expect(init?.headers ?? {}).not.toHaveProperty('authorization');
});
