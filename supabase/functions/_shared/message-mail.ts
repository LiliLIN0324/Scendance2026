/**
 * 私信的邮件提醒（2026-11-29 用户要求：他人在不登录时也能知道他收到话）。
 *
 * 口径：
 *  - 只在 `studios.messages.send` 落库成功后发一封；正文仍只存在
 *    `scene_private.member_messages`，邮件只是「谁给你留了话」的提醒，不是第二个收件箱。
 *  - 缺 `MESSAGE_MAIL_API_KEY` / `MESSAGE_MAIL_FROM` 时整体跳过、不报错：
 *    没有凭据时行为与加这条链路之前完全一致（线上现在就是这种状态）。
 *  - 收件人邮箱只在服务端现取（`studios.members.list` 已回带 email），不落库、不写日志。
 *  - 同一对收发 60 秒内只发一封，防刷屏；任何失败只记事件标识与 HTTP 状态，绝不阻断发消息。
 *  - 给自己留话不发。
 *
 * 默认走 Resend 的 HTTP 接口（无第三方依赖），换供应商只改 `MESSAGE_MAIL_ENDPOINT`。
 */
import type { Backend } from './backend.ts';
import type { Env, Fetcher } from './http.ts';

/** 一对收发的最短发信间隔：连发几条只在第一封提醒里出现。 */
const MAIL_WINDOW_MS = 60_000;
/** 发不出去就当没有：最多等 3 秒，不拖慢发消息的响应。 */
const MAIL_TIMEOUT_MS = 3_000;
const DEFAULT_ENDPOINT = 'https://api.resend.com/emails';
/** 记过的最近一对收发，键是 `发件人:收件人`；条目超过这个数就先清一遍过期项。 */
const lastSentAt = new Map<string, number>();

export function messageMailConfigured(env: Env): boolean {
  return Boolean(env('MESSAGE_MAIL_API_KEY')?.trim() && env('MESSAGE_MAIL_FROM')?.trim());
}

/** 正文是用户输入，进 HTML 一律转义，只保留换行语义。 */
export function escapeMailHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function messageMailDigest(input: { fromName: string; body: string; appUrl?: string }): {
  subject: string;
  text: string;
  html: string;
} {
  const reply = input.appUrl ? `登录幕景回复：${input.appUrl}` : '登录幕景回复。';
  const subject = `幕景 · ${input.fromName} 给你留了话`;
  const text = `${input.fromName} 给你留了一条消息：\n\n${input.body}\n\n${reply}`;
  const html = [
    `<p>${escapeMailHtml(input.fromName)} 给你留了一条消息：</p>`,
    `<p style="white-space:pre-wrap">${escapeMailHtml(input.body)}</p>`,
    `<p>${escapeMailHtml(reply)}</p>`,
  ].join('');
  return { subject, text, html };
}

type MailMember = { userId: string; displayName?: string; email?: string };

/**
 * 给收件人发一封提醒。调用方可以不 await（`waitUntil`），这里自己吞掉所有异常。
 */
export async function mailTeamMessage(
  ctx: { backend: Pick<Backend, 'scene' | 'mailPreference'>; env: Env; fetcher: Fetcher },
  input: { studioId: string; fromUserId: string; toUserId: string; body: string },
): Promise<void> {
  if (!messageMailConfigured(ctx.env)) return;
  // 给自己留话是备忘，不该回到自己邮箱里。
  if (input.fromUserId === input.toUserId) return;
  // 收件人自己关掉了提醒就到此为止。读不到偏好像照发：退出只在明确 false 时生效，
  // 读失败不该让「有人在等你」静默消失（迁移没部署告就是这种情形）。
  try {
    const pref = await ctx.backend.mailPreference?.(input.toUserId, 'message-mail.get', {}) as { enabled?: boolean } | null | undefined;
    if (pref?.enabled === false) return;
  } catch {
    // 只影响这一次的判断，不写日志也不阻断：默认开。
  }
  const pair = `${input.fromUserId}:${input.toUserId}`;
  const now = Date.now();
  if ((lastSentAt.get(pair) ?? 0) + MAIL_WINDOW_MS > now) return;
  const apiKey = ctx.env('MESSAGE_MAIL_API_KEY')!.trim();
  const from = ctx.env('MESSAGE_MAIL_FROM')!.trim();
  const endpoint = ctx.env('MESSAGE_MAIL_ENDPOINT')?.trim() || DEFAULT_ENDPOINT;
  const appUrl = ctx.env('MESSAGE_MAIL_APP_URL')?.trim();
  try {
    // 成员表是这套接口里唯一回带 email 的来源，按 actor 读得到即说明两人同团队。
    const members = (await ctx.backend.scene(input.fromUserId, 'studios.members.list', { studioId: input.studioId })) as MailMember[] | null;
    const rows = Array.isArray(members) ? members : [];
    const to = rows.find(member => member.userId === input.toUserId)?.email?.trim();
    // 收件人已退出团队、或账号没邮箱：不发，也不报错。
    if (!to) return;
    const fromName = rows.find(member => member.userId === input.fromUserId)?.displayName?.trim() || '团队成员';
    lastSentAt.set(pair, now);
    if (lastSentAt.size > 500) {
      for (const [key, at] of lastSentAt) if (at + MAIL_WINDOW_MS <= now) lastSentAt.delete(key);
    }
    const digest = messageMailDigest({ fromName, body: input.body, ...(appUrl ? { appUrl } : {}) });
    const response = await ctx.fetcher(endpoint, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, to: [to], subject: digest.subject, text: digest.text, html: digest.html }),
      signal: AbortSignal.timeout(MAIL_TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
  } catch (error) {
    // 失败不占限频窗口，下一条还能试；日志只记原因，不记正文与邮箱。
    lastSentAt.delete(pair);
    console.warn(JSON.stringify({
      event: 'message_mail_failed',
      at: new Date().toISOString(),
      reason: error instanceof Error ? error.message : String(error),
    }));
  }
}
