import { describe, expect, it, vi } from 'vitest';
import { escapeMailHtml, mailTeamMessage, messageMailConfigured, messageMailDigest } from '../supabase/functions/_shared/message-mail.ts';

const studioId = '50000000-0000-4000-8000-000000000001';
const configured = { MESSAGE_MAIL_API_KEY: 'test-key', MESSAGE_MAIL_FROM: '幕景 <noreply@example.com>' };
const env = (values: Record<string, string>) => (key: string) => values[key];

/** 每个用例用不同的收发对：限频是模块级 60 秒窗口，共用一对会互相挡住。 */
function membersFor(from: string, to: string) {
  return [
    { userId: from, displayName: '丽丽', email: 'lily@example.com' },
    { userId: to, displayName: '终树', email: 'zhongshu@example.com' },
  ];
}

describe('message mail', () => {
  it('sends nothing at all when the mail credentials are absent', async () => {
    const scene = vi.fn(async () => membersFor('user-a', 'user-b'));
    const fetcher = vi.fn<typeof fetch>();
    await mailTeamMessage({ backend: { scene }, env: env({}), fetcher }, { studioId, fromUserId: 'user-a', toUserId: 'user-b', body: '在吗' });
    expect(fetcher).not.toHaveBeenCalled();
    expect(scene).not.toHaveBeenCalled();
  });

  it('mails the recipient on their own address, with the sender name in the subject', async () => {
    const scene = vi.fn(async () => membersFor('user-a', 'user-b'));
    const fetcher = vi.fn<typeof fetch>(async () => new Response('{}', { status: 200 }));
    await mailTeamMessage({ backend: { scene }, env: env(configured), fetcher }, { studioId, fromUserId: 'user-a', toUserId: 'user-b', body: '舞台尺寸改成 8 米。' });
    expect(fetcher).toHaveBeenCalledOnce();
    const [url, init] = fetcher.mock.calls[0]!;
    expect(String(url)).toBe('https://api.resend.com/emails');
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer test-key');
    expect(JSON.parse(String(init?.body))).toMatchObject({
      from: '幕景 <noreply@example.com>',
      to: ['zhongshu@example.com'],
      subject: '幕景 · 丽丽 给你留了话',
    });
    expect(JSON.parse(String(init?.body)).text).toContain('舞台尺寸改成 8 米。');
  });

  it('never mails a memo you send to yourself', async () => {
    const scene = vi.fn(async () => membersFor('user-c', 'user-c'));
    const fetcher = vi.fn<typeof fetch>(async () => new Response('{}', { status: 200 }));
    await mailTeamMessage({ backend: { scene }, env: env(configured), fetcher }, { studioId, fromUserId: 'user-c', toUserId: 'user-c', body: '记一下' });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('skips the recipient who already left the team (no email row)', async () => {
    const scene = vi.fn(async () => [{ userId: 'user-d', displayName: '丽丽', email: 'lily@example.com' }]);
    const fetcher = vi.fn<typeof fetch>(async () => new Response('{}', { status: 200 }));
    await mailTeamMessage({ backend: { scene }, env: env(configured), fetcher }, { studioId, fromUserId: 'user-d', toUserId: 'user-x', body: '在吗' });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('sends at most one reminder per pair per minute, so a burst of messages is not a burst of mail', async () => {
    const scene = vi.fn(async () => membersFor('user-e', 'user-f'));
    const fetcher = vi.fn<typeof fetch>(async () => new Response('{}', { status: 200 }));
    const ctx = { backend: { scene }, env: env(configured), fetcher };
    const input = { studioId, fromUserId: 'user-e', toUserId: 'user-f', body: '第一条' };
    await mailTeamMessage(ctx, input);
    await mailTeamMessage(ctx, { ...input, body: '第二条' });
    expect(fetcher).toHaveBeenCalledOnce();
    expect(JSON.parse(String(fetcher.mock.calls[0]![1]?.body)).text).toContain('第一条');
  });

  it('swallows a provider failure and does not burn the window, so the next message can retry', async () => {
    const scene = vi.fn(async () => membersFor('user-g', 'user-h'));
    const fetcher = vi.fn<typeof fetch>(async () => new Response('nope', { status: 500 }));
    const ctx = { backend: { scene }, env: env(configured), fetcher };
    const input = { studioId, fromUserId: 'user-g', toUserId: 'user-h', body: '在吗' };
    await expect(mailTeamMessage(ctx, input)).resolves.toBeUndefined();
    await mailTeamMessage(ctx, input);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('respects the recipient who turned reminders off', async () => {
    const scene = vi.fn(async () => membersFor('user-i', 'user-j'));
    const mailPreference = vi.fn(async (actor: string | null) => ({ enabled: actor === 'user-j' ? false : true }));
    const fetcher = vi.fn<typeof fetch>(async () => new Response('{}', { status: 200 }));
    await mailTeamMessage({ backend: { scene, mailPreference }, env: env(configured), fetcher }, { studioId, fromUserId: 'user-i', toUserId: 'user-j', body: '在吗' });
    expect(mailPreference).toHaveBeenCalledWith('user-j', 'message-mail.get', {});
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('still sends when the preference cannot be read, so a missing migration is not a silent mute', async () => {
    const scene = vi.fn(async () => membersFor('user-k', 'user-l'));
    const mailPreference = vi.fn(async () => { throw new Error('NOT_FOUND'); });
    const fetcher = vi.fn<typeof fetch>(async () => new Response('{}', { status: 200 }));
    await mailTeamMessage({ backend: { scene, mailPreference }, env: env(configured), fetcher }, { studioId, fromUserId: 'user-k', toUserId: 'user-l', body: '在吗' });
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it('escapes the message body before it reaches the html part', () => {
    expect(escapeMailHtml('<b>粗</b> & "引"')).toBe('&lt;b&gt;粗&lt;/b&gt; &amp; &quot;引&quot;');
    const digest = messageMailDigest({ fromName: '丽丽', body: '<script>x</script>', appUrl: 'https://app.example.com' });
    expect(digest.html).not.toContain('<script>');
    expect(digest.html).toContain('&lt;script&gt;');
    expect(digest.text).toContain('登录幕景回复：https://app.example.com');
  });
});

describe('messageMailConfigured：两项凭据都非空才视为配齐', () => {
  it('全缺、缺其一或纯空白都返回 false，链路整体跳过不报错', () => {
    expect(messageMailConfigured(env({}))).toBe(false);
    expect(messageMailConfigured(env({ MESSAGE_MAIL_API_KEY: 'key' }))).toBe(false);
    expect(messageMailConfigured(env({ MESSAGE_MAIL_FROM: '幕景 <a@b.test>' }))).toBe(false);
    expect(messageMailConfigured(env({ MESSAGE_MAIL_API_KEY: '   ', MESSAGE_MAIL_FROM: '  ' }))).toBe(false);
  });

  it('两项配齐（含首尾空白）返回 true', () => {
    expect(messageMailConfigured(env({ MESSAGE_MAIL_API_KEY: '  key  ', MESSAGE_MAIL_FROM: '  幕景 <a@b.test>  ' }))).toBe(true);
  });
});
