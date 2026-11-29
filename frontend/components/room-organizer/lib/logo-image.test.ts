import { describe, expect, it } from 'vitest';
import { LOGO_SOURCE_BOX, LOGO_URL_MAX, logoTargetSize } from './logo-image';

describe('报价单标志的压缩尺寸', () => {
  it('长边超过框时按比例收到框内', () => {
    expect(logoTargetSize(1024, 1024)).toEqual({ width: 480, height: 480 });
    expect(logoTargetSize(2000, 500)).toEqual({ width: 480, height: 120 });
  });

  it('竖长标志按高收，不裁边', () => {
    expect(logoTargetSize(200, 1600)).toEqual({ width: 60, height: 480 });
  });

  it('本来就小的图不放大', () => {
    expect(logoTargetSize(300, 100)).toEqual({ width: 300, height: 100 });
    expect(logoTargetSize(LOGO_SOURCE_BOX, 1)).toEqual({ width: 480, height: 1 });
  });

  it('尺寸读不到时返回 0，交给调用方判失败', () => {
    expect(logoTargetSize(0, 0)).toEqual({ width: 0, height: 0 });
    expect(logoTargetSize(Number.NaN, 10)).toEqual({ width: 0, height: 0 });
    expect(logoTargetSize(-5, 10)).toEqual({ width: 0, height: 0 });
  });

  it('落库上限与后端 plan-editor 的 80,000 字符一致', () => {
    expect(LOGO_URL_MAX).toBe(80_000);
  });
});
