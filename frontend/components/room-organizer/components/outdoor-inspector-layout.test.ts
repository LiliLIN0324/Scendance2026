/**
 * 属性卡版式契约（2026-12-01 用户：「这个属性是不是太宽了」）。
 *
 * 只断言「宽度不随内容变」这条结构事实，不靠截图、也不断言某句文案原文：
 * 卡片定宽过，一句 60 字的状态回执就再也撑不宽它；哪天有人把 width 去掉，
 * 这里先红，而不是等生产上整卡盖住六成地图才发现。
 */
import { describe, expect, it } from 'vitest';
import {
  SELECTION_CARD_WIDTH,
  inspectorCardBodyStyle,
  inspectorCardStyle,
  inspectorStackStyle,
} from './outdoor-inspector-layout';

describe('属性卡版式', () => {
  it('属性卡按 key 拿到定宽，不依赖调用方再传 fixedWidth', () => {
    const style = inspectorCardStyle({ key: 'selection' });
    expect(style.width).toBe(SELECTION_CARD_WIDTH);
    // 268 是「卡内 12px 内边距 + 长回执折成两行」的实测落点；>= 320 会重新盖住地图。
    expect(SELECTION_CARD_WIDTH).toBeLessThanOrEqual(280);
  });

  it('定宽不会被宿主或长内容顶破：maxWidth 仍是 100%', () => {
    const style = inspectorCardStyle({ key: 'selection' });
    expect(style.maxWidth).toBe('100%');
    expect(style.minWidth).toBe(0);
  });

  it('显式 fixedWidth 优先于 key 缺省值，未知 key 不擅自定宽', () => {
    expect(inspectorCardStyle({ key: 'selection', fixedWidth: 240 }).width).toBe(240);
    expect(inspectorCardStyle({ key: 'measure' }).width).toBeUndefined();
  });

  it('卡片体只纵向滚动：长回执在卡内折行，横向滚动留给候选条', () => {
    const body = inspectorCardBodyStyle({ key: 'selection' });
    expect(body.overflowX).toBe('hidden');
    expect(body.overflowY).toBe('auto');
    expect(body.minWidth).toBe(0);
  });

  it('外层浮条仍同时受宿主与视口两道上限约束', () => {
    const stack = inspectorStackStyle(null);
    expect(stack.maxWidth).toBe('min(calc(100% - 32px), calc(100vw - 32px))');
  });
});