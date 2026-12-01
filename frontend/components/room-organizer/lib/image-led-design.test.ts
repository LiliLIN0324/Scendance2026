import { describe, expect, it } from 'vitest';
import { isImageLedDesignRequest } from './image-led-design';

describe('看图重排的触发口径', () => {
  it('图 + 明确改动意图才算', () => {
    expect(isImageLedDesignRequest('按这张照片重排一版', 1)).toBe(true);
    expect(isImageLedDesignRequest('照这张现场图改成仪式区靠左', 2)).toBe(true);
    expect(isImageLedDesignRequest('按这个截图调整一下布置', 1)).toBe(true);
  });

  it('纯提问、纯描述、无关附图都不触发', () => {
    expect(isImageLedDesignRequest('这张图里是什么', 1)).toBe(false);
    expect(isImageLedDesignRequest('按这张照片重排', 0)).toBe(false);
    expect(isImageLedDesignRequest('重排一下', 1)).toBe(false);
    expect(isImageLedDesignRequest('', 1)).toBe(false);
  });
});