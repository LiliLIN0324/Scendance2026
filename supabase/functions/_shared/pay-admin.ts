/**
 * 内部开发者豁免判定（纯函数，便于在 Node 单测里覆盖）。
 *
 * 第一性原理：豁免要认的是「服务端验签确认的登录账号」，而不是前端上报的
 * ownerKey 字符串——后者跟着浏览器缓存/设备走，且可被构造冒充。命中名单的
 * uid 由 pay-api 用 service_role `auth.getUser(token)` 验签后传入；这里只做
 * 无副作用的解析与匹配，不接触凭证明文。
 */

/** 从 `Authorization: Bearer <token>` 头取出 token；缺失或形态不符返回 null。 */
export function parseBearerToken(header: string | null): string | null {
  if (!header) return null;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match ? match[1].trim() : null;
}

/** 解析逗号分隔的内部 uid 名单：去空白、去空项。 */
export function adminUserIds(raw: string | null | undefined): string[] {
  return (raw ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

/** uid 是否在内部名单内（大小写不敏感；空 uid 不命中）。 */
export function isAdminUid(uid: string | null | undefined, list: string[]): boolean {
  if (!uid) return false;
  const candidate = uid.toLowerCase();
  return list.some((id) => id.toLowerCase() === candidate);
}
