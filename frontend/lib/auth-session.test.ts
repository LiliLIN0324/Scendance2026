// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { safeReturnPath } from './auth-provider';
import { BackendSession, getBackendConfig } from './backend-session';
import { clearSupabaseBrowserCookies } from './supabase/client';

const config = getBackendConfig({ url: 'https://example.supabase.co', anonKey: 'public-test' });
const auth = { access_token: 'access-test', refresh_token: 'refresh-test', expires_in: 3600, user: { id: 'user-test', email: 'test@example.com' } };
const response = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });
const fetchMock = vi.fn<typeof fetch>();
/**
 * auth cookie 是 90 天持久 cookie，jsdom 里跨用例不会自己消失：上一个用例登出的
 * 过期 token 会被下一个 `new BackendSession` 在初始化时恢复，接着发一次刷新请求，
 * 而 mock 队列已空 → fetch 返回 undefined → auth-js 读 `res.ok` 抛错，
 * 变成"6 个用例全过但整轮 exit 1"的未处理拒绝。清理走产品自己的同名函数。
 */
beforeEach(() => {
  sessionStorage.clear();
  clearSupabaseBrowserCookies();
  fetchMock.mockReset();
  // `vi.fn<typeof fetch>()` 没有排队值时返回 undefined，这不是任何真实 fetch 的行为：
  // auth-js 的构造期 initialize 会在用例断言之外补一次刷新，读到 undefined 就抛
  // 「reading 'ok'」并变成整轮 exit 1 的未处理拒绝。给一个合法但无会话的兜底响应，
  // 让桩守住 fetch 的类型契约；用例仍用 mockResolvedValueOnce 精确控制每次调用。
  fetchMock.mockResolvedValue(new Response('{}', { status: 200 }));
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => { vi.unstubAllGlobals(); clearSupabaseBrowserCookies(); });

it('restores a verified session after reload without reusing the editor lease identity', async () => {
  const first = new BackendSession(config, sessionStorage);
  fetchMock.mockResolvedValueOnce(response(auth));
  await first.signIn('test@example.com', 'test-password');
  const oldId = first.getSnapshot().sessionId;
  first.dispose();
  const second = new BackendSession(config, sessionStorage);
  fetchMock.mockResolvedValueOnce(response(auth.user));
  await second.restoreSession();
  expect(String(fetchMock.mock.calls[1][0])).toBe(`${config.url}/auth/v1/user`);
  expect(second.getSnapshot()).toMatchObject({ user: auth.user, lease: null, status: 'ready' });
  expect(second.getSnapshot().sessionId).not.toBe(oldId);
  fetchMock.mockResolvedValueOnce(response({}));
  await second.signOut();
  expect(sessionStorage.length).toBe(0);
});

it('rejects revoked cookie sessions after Auth verification', async () => {
  const first = new BackendSession(config);
  fetchMock.mockResolvedValueOnce(response(auth));
  await first.signIn('test@example.com', 'test-password');
  fetchMock.mockResolvedValueOnce(response({}, 401));
  const reopened = new BackendSession(config);
  await reopened.restoreSession();
  expect(reopened.getSnapshot().user).toBeNull();
  expect(reopened.getSnapshot().writeBlocked).toBe(true);
  first.dispose();
  reopened.dispose();
});

it('refreshes an expired cookie session and waits for confirmation after signup', async () => {
  // 这条必须按 URL 应答，不能按调用次序排队：GoTrueClient 的构造期 initialize 是
  // fire-and-forget，它会在断言之外补一次刷新，排队式 mock 会被它抢走一条，
  // 用例就变成"换个时序就红"。按 URL 分子定好，谁来问都拿到该拿的那份。
  fetchMock.mockImplementation(async (input) => {
    const url = String(input);
    if (url.includes('grant_type=refresh_token')) return response(auth);
    if (url.includes('grant_type=password')) return response({ ...auth, expires_in: 1 });
    if (url.includes('/auth/v1/signup')) return response({ id: 'new-user' });
    if (url.includes('/auth/v1/user')) return response(auth.user);
    if (url.includes('/projects')) return response([]);
    return response({});
  });
  const session = new BackendSession(config);
  await session.signIn('test@example.com', 'test-password');
  await session.listProjects();
  expect(fetchMock.mock.calls.some((call) => String(call[0]).includes('grant_type=refresh_token'))).toBe(true);
  expect(session.getSnapshot().user).toEqual(auth.user);
  // 上面签的是 expires_in=1 的会话：cookie 里留着已过期 token，直接 new 下一个客户端
  // 会在构造期恢复它并补一次刷新。注册要验的是"新邮箱没有会话"，先清干净再建。
  clearSupabaseBrowserCookies();
  const signup = new BackendSession(config);
  expect(await signup.signUp('new@example.com', 'long-test-password', '新人', 'https://app.example/auth/callback')).toBe(false);
  expect(signup.getSnapshot().user).toBeNull();
  session.dispose();
  signup.dispose();
});

it('rejects external and recursive return destinations', () => {
  for (const value of ['//evil.example', '/\\evil.example', 'https://evil.example', '/auth/callback', '/reset-password', null]) expect(safeReturnPath(value)).toBe('/');
  expect(safeReturnPath('/?scene=1#view')).toBe('/?scene=1#view');
});

it('restores the same guest identity after reload and reuses it without another signup', async () => {
  const guest = { ...auth, user: { id: 'guest-test', is_anonymous: true } };
  const first = new BackendSession(config, sessionStorage);
  fetchMock.mockResolvedValueOnce(response(guest));
  await first.signInAsGuest();
  first.dispose();
  const second = new BackendSession(config, sessionStorage);
  fetchMock.mockResolvedValueOnce(response(guest.user));
  await second.restoreSession();
  expect(await second.signInAsGuest()).toEqual(guest.user);
  expect(fetchMock).toHaveBeenCalledTimes(2);
  second.dispose();
});

it('does not let a late guest response restore a signed-out identity', async () => {
  const session = new BackendSession(config, sessionStorage);
  let complete!: (value: Response) => void;
  fetchMock.mockImplementationOnce(() => new Promise(resolve => { complete = resolve; }));
  const pending = session.signInAsGuest();
  await session.signOut();
  complete(response({ ...auth, user: { id: 'guest-test', is_anonymous: true } }));
  await expect(pending).rejects.toMatchObject({ code: 'SESSION_CHANGED' });
  expect(session.getSnapshot().user).toBeNull();
  expect(sessionStorage.length).toBe(0);
  session.dispose();
});
