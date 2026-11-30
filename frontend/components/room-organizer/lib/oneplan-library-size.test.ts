import { describe, expect, it } from 'vitest';
import { parseViewBox } from './oneplan-library-size';

describe('parseViewBox：只取 SVG viewBox 宽高，非法形态回落 null', () => {
  it('空格 / 逗号 / 混合分隔的合法四段解析为宽高', () => {
    expect(parseViewBox('0 0 24 24')).toEqual({ w: 24, h: 24 });
    expect(parseViewBox('0,0,10,20')).toEqual({ w: 10, h: 20 });
    expect(parseViewBox('0 0,10 20')).toEqual({ w: 10, h: 20 });
    expect(parseViewBox('  1 2 30 12  ')).toEqual({ w: 30, h: 12 });
  });

  it('未提供 / 空串回落 null', () => {
    expect(parseViewBox(undefined)).toBeNull();
    expect(parseViewBox('')).toBeNull();
  });

  it('段数不对、含非数字、零宽或零高回落 null', () => {
    expect(parseViewBox('0 0 24')).toBeNull();
    expect(parseViewBox('0 0 24 24 1')).toBeNull();
    expect(parseViewBox('0 0 abc 24')).toBeNull();
    expect(parseViewBox('0 0 0 24')).toBeNull();
    expect(parseViewBox('0 0 24 0')).toBeNull();
  });

  it('负值取绝对值', () => {
    expect(parseViewBox('0 0 -10 -20')).toEqual({ w: 10, h: 20 });
  });
});
