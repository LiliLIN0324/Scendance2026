// @vitest-environment jsdom
/**
 * 玉泉底图护栏（2026-12-05 第二十八批）。
 *
 * 为什么补：底图上唯一可点的是「01 鱼乐园长廊」那颗标记，坏掉的表现是键盘点不到、
 * 或点了没反应、或选中态看不出来；另外主池标签上的尺寸是手写的，
 * 一旦有人改了 `yuquan-data` 的取点而忘了改标签，图上就会写着一个和几何对不上的尺寸。
 */
import { fireEvent, render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { hallMarker, mainPool, site, traces } from './yuquan-data';
import { YuquanBase } from './yuquan-plan';

function view(activePoint = '') {
  const choosePoint = vi.fn();
  const rendered = render(<svg><YuquanBase activePoint={activePoint} choosePoint={choosePoint} /></svg>);
  const marker = rendered.container.querySelector('g[role="button"]') as SVGGElement;
  return {
    ...rendered,
    choosePoint,
    marker,
    texts: () => Array.from(rendered.container.querySelectorAll('text')).map(text => text.textContent),
    polygons: () => Array.from(rendered.container.querySelectorAll('polygon')) as SVGPolygonElement[],
    polylines: () => Array.from(rendered.container.querySelectorAll('polyline')) as SVGPolylineElement[],
  };
}

describe('YuquanBase 底图', () => {
  it('铺满场地：底色 + 5 米网格两张矩形', () => {
    const { container } = view();
    const rects = Array.from(container.querySelectorAll('rect')) as SVGRectElement[];
    expect(rects).toHaveLength(2);
    expect(rects.every(rect => rect.getAttribute('width') === String(site.width) && rect.getAttribute('height') === String(site.height))).toBe(true);
    expect(rects[1].getAttribute('fill')).toBe('url(#yuquan-grid)');
    expect(container.querySelector('pattern#yuquan-grid')?.getAttribute('width')).toBe('5');
  });

  it('厅堂画成面、线条与园路画成线；园路是虚线', () => {
    const { polygons, polylines } = view();
    const halls = traces.filter(trace => trace.kind === 'hall');
    const lines = traces.filter(trace => trace.kind !== 'hall');
    // 三座厅堂 + 主池一张面。
    expect(polygons()).toHaveLength(halls.length + 1);
    expect(polylines()).toHaveLength(lines.length);
    const dashed = polylines().filter(line => line.getAttribute('stroke-dasharray') === '1.15 .65');
    expect(dashed).toHaveLength(traces.filter(trace => trace.kind === 'path').length);
    expect(polylines().filter(line => line.getAttribute('stroke') === '#555b51')).toHaveLength(traces.filter(trace => trace.kind === 'line').length);
  });

  it('主池的面与标签都在，标签写的是调查尺寸', () => {
    const { texts } = view();
    expect(texts()).toContain('玉泉主池');
    expect(texts()).toContain('27.6 × 15.4 m · 调查值');
    expect(texts()).toContain('原图线条无法可靠辨认处留白');
  });

  it('主池标签上的调查尺寸与取点几何对得上（改取点不改标签就会红）', () => {
    const edge = (a: number, b: number) => Math.hypot(mainPool[b]!.x - mainPool[a]!.x, mainPool[b]!.y - mainPool[a]!.y);
    const long = Math.max(edge(0, 1), edge(1, 2));
    const short = Math.min(edge(0, 1), edge(1, 2));
    const label = view().texts().find(text => text?.includes('调查值')) as string;
    const match = label.match(/([\d.]+) × ([\d.]+) m/)!;
    // 标签写的是调查值（27.6 × 15.4 m），取点几何是按 2.73 px/m 反推的近似（长边 27.66 m），
    // 两者差在 0.1 m 内即为一致；取点被改动到别处时这里立刻红。
    expect(Math.abs(Number(match[1]) - long)).toBeLessThanOrEqual(0.1);
    expect(Math.abs(Number(match[2]) - short)).toBeLessThanOrEqual(0.1);
  });

  it('主池标签落在主池中心附近', () => {
    const { container } = view();
    const labels = Array.from(container.querySelectorAll('text')).filter(text => text.textContent === '玉泉主池' || text.textContent?.includes('调查值')) as SVGTextElement[];
    const centerX = mainPool.reduce((sum, point) => sum + point.x, 0) / mainPool.length;
    const centerY = mainPool.reduce((sum, point) => sum + point.y, 0) / mainPool.length;
    for (const label of labels) {
      expect(Math.abs(Number(label.getAttribute('x')) - centerX)).toBeLessThan(1);
      expect(Math.abs(Number(label.getAttribute('y')) - centerY)).toBeLessThan(4);
    }
  });

  it('有指北针与 10 米比例尺', () => {
    const { texts } = view();
    expect(texts()).toContain('N');
    expect(texts()).toContain('0');
    expect(texts()).toContain('10 m');
  });

  it('底图线条整组对读屏隐藏（只有那颗标记可操作）', () => {
    const { container, marker } = view();
    const hidden = Array.from(container.querySelectorAll('g[aria-hidden="true"]'));
    expect(hidden.length).toBeGreaterThan(0);
    expect(marker.getAttribute('aria-hidden')).toBeNull();
  });
});

describe('YuquanBase 01 标记', () => {
  it('是一颗可聚焦的按钮，位置就是题匾取点', () => {
    const { marker } = view();
    expect(marker.getAttribute('role')).toBe('button');
    expect(marker.getAttribute('tabindex')).toBe('0');
    expect(marker.getAttribute('aria-label')).toBe('鱼乐园长廊');
    expect(marker.getAttribute('transform')).toBe(`translate(${hallMarker.x} ${hallMarker.y})`);
  });

  it('没选中：aria-pressed 为 false，圆点浅底深字', () => {
    const { marker } = view('');
    expect(marker.getAttribute('aria-pressed')).toBe('false');
    const circles = Array.from(marker.querySelectorAll('circle')) as SVGCircleElement[];
    expect(circles[1].getAttribute('fill')).toBe('#fff8e7');
    expect((marker.querySelector('text') as SVGTextElement).getAttribute('fill')).toBe('#275846');
  });

  it('选中：aria-pressed 为 true，圆点深底白字', () => {
    const { marker } = view('01');
    expect(marker.getAttribute('aria-pressed')).toBe('true');
    const circles = Array.from(marker.querySelectorAll('circle')) as SVGCircleElement[];
    expect(circles[1].getAttribute('fill')).toBe('#275846');
    expect((marker.querySelector('text') as SVGTextElement).getAttribute('fill')).toBe('#fff');
  });

  it('点一下把 01 交出去', () => {
    const { marker, choosePoint } = view();
    fireEvent.click(marker);
    expect(choosePoint).toHaveBeenCalledWith('01');
  });

  it('回车与空格等效，并吃掉默认行为（空格不该滚页面）', () => {
    const { marker, choosePoint } = view();
    const enter = fireEvent.keyDown(marker, { key: 'Enter' });
    const space = fireEvent.keyDown(marker, { key: ' ' });
    expect(enter).toBe(false);
    expect(space).toBe(false);
    expect(choosePoint).toHaveBeenCalledTimes(2);
    expect(choosePoint).toHaveBeenCalledWith('01');
  });

  it('其它键不触发', () => {
    const { marker, choosePoint } = view();
    fireEvent.keyDown(marker, { key: 'a' });
    fireEvent.keyDown(marker, { key: 'Escape' });
    expect(choosePoint).not.toHaveBeenCalled();
  });

  it('外圈有一块透明的大命中区（小圆点不好点）', () => {
    const { marker } = view();
    const circles = Array.from(marker.querySelectorAll('circle')) as SVGCircleElement[];
    expect(circles[0].getAttribute('fill')).toBe('transparent');
    expect(Number(circles[0].getAttribute('r'))).toBeGreaterThan(Number(circles[1].getAttribute('r')));
  });
});
