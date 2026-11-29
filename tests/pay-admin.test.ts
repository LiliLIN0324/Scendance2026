// 内部豁免纯函数：token 解析、uid 名单清洗与匹配。判定基于服务端验签 uid，
// 不信任前端上报的 ownerKey 字符串。
import { describe, expect, it } from 'vitest';
import { adminUserIds, isAdminUid, parseBearerToken } from '../supabase/functions/_shared/pay-admin.ts';

describe('parseBearerToken', () => {
  it('取出 Bearer 后的 token，scheme 大小写不敏感', () => {
    expect(parseBearerToken('Bearer abc.def.ghi')).toBe('abc.def.ghi');
    expect(parseBearerToken('bearer tok-123')).toBe('tok-123');
  });

  it('缺失、非 Bearer、空内容都返回 null', () => {
    expect(parseBearerToken(null)).toBeNull();
    expect(parseBearerToken('')).toBeNull();
    expect(parseBearerToken('Basic abcdef')).toBeNull();
    expect(parseBearerToken('Bearer')).toBeNull();
  });
});

describe('adminUserIds', () => {
  it('逗号分隔、去空白、去空项', () => {
    expect(adminUserIds('  u-1 , u-2 ,,  ')).toEqual(['u-1', 'u-2']);
  });

  it('空值返回空名单', () => {
    expect(adminUserIds('')).toEqual([]);
    expect(adminUserIds(null)).toEqual([]);
    expect(adminUserIds(undefined)).toEqual([]);
  });
});

describe('isAdminUid', () => {
  const list = ['56356f34-a34f-4745-b418-29e16e1de728', 'df3e46eb-37e6-4ac9-823f-2ba59d084b7c'];

  it('命中名单（大小写不敏感）', () => {
    expect(isAdminUid('56356f34-a34f-4745-b418-29e16e1de728', list)).toBe(true);
    expect(isAdminUid('DF3E46EB-37E6-4AC9-823F-2BA59D084B7C', list)).toBe(true);
  });

  it('未命中、空 uid、空名单都不豁免', () => {
    expect(isAdminUid('other-uid', list)).toBe(false);
    expect(isAdminUid(null, list)).toBe(false);
    expect(isAdminUid('u-1', [])).toBe(false);
  });
});
