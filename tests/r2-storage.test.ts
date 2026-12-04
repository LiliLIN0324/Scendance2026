import { describe, expect, it } from 'vitest';
import { createR2Storage, storageDriver } from '../supabase/functions/_shared/r2-storage.ts';
import type { Env } from '../supabase/functions/_shared/http.ts';

const env = (values: Record<string, string | undefined>): Env => (key) => values[key];

describe('storageDriver 驱动选择', () => {
  it.each([
    [undefined, 'supabase'],
    ['supabase', 'supabase'],
    ['SUPABASE', 'supabase'],
    ['  r2  ', 'r2'],
    ['R2', 'r2'],
  ])('raw %j 落成 %s', (raw, expected) => {
    expect(storageDriver(env({ SCENE_STORAGE_DRIVER: raw }))).toBe(expected);
  });

  it('空串与未知驱动抛 STORAGE_DRIVER_INVALID 500，避免拼错变量名后静默留在 Supabase 上继续出网', () => {
    for (const raw of ['', 's3']) {
      expect(() => storageDriver(env({ SCENE_STORAGE_DRIVER: raw }))).toThrow(
        expect.objectContaining({ code: 'STORAGE_DRIVER_INVALID', status: 500 }),
      );
    }
  });
});

describe('createR2Storage 装配', () => {
  it('非 r2 驱动返回 null，由 backend 沿用 Supabase 实现', () => {
    expect(createR2Storage(env({}))).toBeNull();
    expect(createR2Storage(env({ SCENE_STORAGE_DRIVER: 'supabase' }))).toBeNull();
  });

  it('r2 但缺公开基址抛 R2_PUBLIC_BASE_MISSING 500，不悄悄走旧路', () => {
    const e = env({
      SCENE_STORAGE_DRIVER: 'r2',
      R2_ACCOUNT_ID: 'acct',
      R2_ACCESS_KEY_ID: 'ak',
      R2_SECRET_ACCESS_KEY: 'sk',
    });
    expect(() => createR2Storage(e)).toThrow(expect.objectContaining({ code: 'R2_PUBLIC_BASE_MISSING', status: 500 }));
  });

  it('配齐凭据与基址返回驱动，sign 走稳定公开地址并编码保留字符', async () => {
    const e = env({
      SCENE_STORAGE_DRIVER: 'r2',
      R2_ACCOUNT_ID: 'acct',
      R2_ACCESS_KEY_ID: 'ak',
      R2_SECRET_ACCESS_KEY: 'sk',
      R2_PUBLIC_BASE: 'https://assets.example.com/',
    });
    const driver = createR2Storage(e);
    expect(driver).not.toBeNull();
    await expect(driver!.sign('models/a b.glb')).resolves.toBe('https://assets.example.com/models/a%20b.glb');
  });
});
