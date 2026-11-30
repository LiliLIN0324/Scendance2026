import { describe, expect, it } from 'vitest';
import {
  collectDarkSelectors,
  contrastRatio,
  luminance,
  parseRules,
  saturation,
  stripVarFallback,
  toHex,
} from './theme-coverage';

describe('luminance', () => {
  it('纯白为 1、纯黑为 0，3 位与 8 位 hex 归一后一致', () => {
    expect(luminance('#ffffff')).toBe(1);
    expect(luminance('#fff')).toBe(1);
    expect(luminance('#ffffffff')).toBe(1);
    expect(luminance('#000000')).toBe(0);
  });

  it('非法、过短或非十六进制返回 null', () => {
    expect(luminance('#gggggg')).toBeNull();
    expect(luminance('#12')).toBeNull();
    expect(luminance('red')).toBeNull();
  });

  it('灰色亮度介于黑白之间', () => {
    const gray = luminance('#808080');
    expect(gray).not.toBeNull();
    expect(gray! > 0 && gray! < 1).toBe(true);
  });
});

describe('saturation', () => {
  it('纯红饱和 1，黑白灰近中性为 0', () => {
    expect(saturation('#ff0000')).toBe(1);
    expect(saturation('#ffffff')).toBe(0);
    expect(saturation('#000000')).toBe(0);
    expect(saturation('#808080')).toBe(0);
  });

  it('3 位 hex 归一；非法返回 null', () => {
    expect(saturation('#f00')).toBe(1);
    expect(saturation('#zz')).toBeNull();
  });
});

describe('contrastRatio', () => {
  it('黑白对比为 21，同色为 1', () => {
    expect(contrastRatio('#ffffff', '#000000')).toBeCloseTo(21, 5);
    expect(contrastRatio('#808080', '#808080')).toBeCloseTo(1, 5);
  });

  it('任一颜色非法即返回 null', () => {
    expect(contrastRatio('#ffffff', '#nope')).toBeNull();
    expect(contrastRatio('#nope', '#ffffff')).toBeNull();
  });
});

describe('toHex', () => {
  it('命名色、3 位、6 位 hex 归一为 #rrggbb', () => {
    expect(toHex('white')).toBe('#ffffff');
    expect(toHex('#fff')).toBe('#ffffff');
    expect(toHex('#ffffff')).toBe('#ffffff');
    expect(toHex('rgb(255, 0, 0)')).toBe('#ff0000');
    expect(toHex('hsl(0, 100%, 50%)')).toBe('#ff0000');
  });

  it('半透明色纱（α<0.85）返回 null，高透明保留', () => {
    expect(toHex('rgba(255, 0, 0, 0.5)')).toBeNull();
    expect(toHex('#88888880')).toBeNull();
    expect(toHex('#888888dd')).toBe('#888888');
  });

  it('非法字面量返回 null', () => {
    expect(toHex('#gggggg')).toBeNull();
    expect(toHex('transparent')).toBeNull();
    expect(toHex('')).toBeNull();
  });
});

describe('stripVarFallback', () => {
  it('剥离 var(--tok, fallback) 的兜底值，只留 token', () => {
    expect(stripVarFallback('var(--panel-bg, #fff)')).toBe('var(--panel-bg)');
    expect(stripVarFallback('var(--panel-bg)')).toBe('var(--panel-bg)');
  });

  it('不含 var 的字面色原样返回', () => {
    expect(stripVarFallback('#fff')).toBe('#fff');
    expect(stripVarFallback('rgba(0,0,0,0.2)')).toBe('rgba(0,0,0,0.2)');
  });
});

describe('parseRules', () => {
  const css = [
    '.sc-a { color: #fff; }',
    ':root { --panel: #fff; }',
    'body.is-theme-dark .sc-a { color: #000; }',
    '@media (min-width: 1px) { .sc-b { background: #eee; } }',
  ].join('\n');

  it('抽取普通规则，排除 :root 与暗色覆盖规则，@media 内规则下钻抽出', () => {
    const rules = parseRules('test.css', css);
    expect(rules.map((r) => r.selector)).toEqual(['.sc-a', '.sc-b']);
  });

  it('记录命中行号', () => {
    const rules = parseRules('test.css', css);
    expect(rules[0]?.line).toBe(1);
    expect(rules[1]?.line).toBe(4);
  });
});

describe('collectDarkSelectors', () => {
  it('提取 body.is-theme-dark 后的末级选择器，逗号分组逐条归一', () => {
    const files = [
      {
        file: 'a.css',
        css: 'body.is-theme-dark .a,\nbody.is-theme-dark .b { color: #000; }\nbody.is-theme-dark  .c  { color: #111; }',
      },
    ];
    expect([...collectDarkSelectors(files)].sort()).toEqual(['.a', '.b', '.c']);
  });

  it('没有暗色覆盖时返回空集合', () => {
    expect(collectDarkSelectors([{ file: 'a.css', css: '.x { color: #fff; }' }])).toEqual(new Set());
  });
});
