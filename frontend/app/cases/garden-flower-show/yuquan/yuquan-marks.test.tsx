// @vitest-environment jsdom
/**
 * 玉泉案例标注层护栏（2026-12-05 第二十八批）。
 *
 * 为什么补：这层画的是「活动边界 / 用途分区 / 观众路线 / 物流路线」四类手绘标注，坏掉的表现是
 * 标了却看不见或分不清：隐藏了还画、闭合分区画成折线、物流路线和观众路线长得一样、
 * 草稿点没跟着鼠标走。
 */
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Marks, layerTypes, type Mark } from './yuquan-marks';

const mark = (over: Partial<Mark> = {}): Mark => ({
  id: 1,
  type: 'boundary',
  points: [{ x: 10, y: 10 }, { x: 40, y: 10 }, { x: 40, y: 30 }],
  ...over,
});

function view(props: { items?: Mark[]; draft?: Omit<Mark, 'id'> | null; hidden?: readonly (typeof layerTypes)[number]['id'][] } = {}) {
  const rendered = render(<svg><Marks items={props.items ?? []} draft={props.draft ?? null} hidden={props.hidden ?? []} /></svg>);
  const group = rendered.container.querySelector('g') as SVGGElement;
  return {
    ...rendered,
    group,
    labels: () => Array.from(group.querySelectorAll('text')).map(text => text.textContent),
    polygons: () => Array.from(group.querySelectorAll('polygon')) as SVGPolygonElement[],
    polylines: () => Array.from(group.querySelectorAll('polyline')) as SVGPolylineElement[],
    circles: () => Array.from(group.querySelectorAll('circle')) as SVGCircleElement[],
  };
}

describe('layerTypes', () => {
  it('四类标注：边界与分区是闭合面，观众与物流是线', () => {
    expect(layerTypes.map(type => type.id)).toEqual(['boundary', 'area', 'public', 'logistics']);
    expect(layerTypes.filter(type => type.closed).map(type => type.id)).toEqual(['boundary', 'area']);
    expect(layerTypes.every(type => /^#[0-9a-f]{6}$/i.test(type.color))).toBe(true);
    expect(new Set(layerTypes.map(type => type.title)).size).toBe(4);
  });
});

describe('Marks 渲染', () => {
  it('整层对读屏隐藏且不吃指针（标注不能挡住底下的点选）', () => {
    const { group } = view();
    expect(group.getAttribute('aria-hidden')).toBe('true');
    expect(group.getAttribute('pointer-events')).toBe('none');
  });

  it('没有标注时什么都不画', () => {
    const { group } = view();
    expect(group.querySelectorAll('polygon, polyline, circle, text')).toHaveLength(0);
  });

  it('闭合标注画成半透明面 + 同色描边', () => {
    const { polygons, labels } = view({ items: [mark({ id: 3, type: 'area' })] });
    expect(polygons()).toHaveLength(1);
    expect(polygons()[0].getAttribute('points')).toBe('10,10 40,10 40,30');
    expect(polygons()[0].getAttribute('fill')).toBe('#547e40');
    expect(polygons()[0].getAttribute('fill-opacity')).toBe('.23');
    expect(polygons()[0].getAttribute('stroke')).toBe('#547e40');
    expect(labels()).toEqual(['用途分区 L3']);
  });

  it('路线画成不填充的折线：观众实线、物流虚线', () => {
    const { polylines, labels } = view({ items: [mark({ id: 1, type: 'public' }), mark({ id: 2, type: 'logistics' })] });
    expect(polylines()).toHaveLength(2);
    expect(polylines()[0].getAttribute('fill')).toBe('none');
    expect(polylines()[0].getAttribute('stroke')).toBe('#245d82');
    expect(polylines()[0].getAttribute('stroke-dasharray')).toBeNull();
    expect(polylines()[1].getAttribute('stroke')).toBe('#92507e');
    expect(polylines()[1].getAttribute('stroke-dasharray')).toBe('1.15 .65');
    expect(labels()).toEqual(['观众路线 L1', '物流路线 L2']);
  });

  it('标签落在第一个点右上方，并带一圈底色描边（压在图上也能读）', () => {
    const { group } = view({ items: [mark({ id: 7, type: 'boundary', points: [{ x: 12.5, y: 20 }] })] });
    const label = group.querySelector('text') as SVGTextElement;
    expect(label.getAttribute('x')).toBe('13.2');
    expect(label.getAttribute('y')).toBe('19.15');
    expect(label.getAttribute('paint-order')).toBe('stroke');
    expect(label.getAttribute('stroke')).toBe('#f9f6ed');
    expect(label.textContent).toBe('活动边界 L7');
  });

  it('隐藏的层不画（按 id 过滤）', () => {
    const { polygons, polylines, labels } = view({
      items: [mark({ id: 1, type: 'boundary' }), mark({ id: 2, type: 'public' }), mark({ id: 3, type: 'area' })],
      hidden: ['boundary', 'public'],
    });
    expect(polygons()).toHaveLength(1);
    expect(polylines()).toHaveLength(0);
    expect(labels()).toEqual(['用途分区 L3']);
  });

  it('草稿：虚线连起来，每个点一颗小圆', () => {
    const { polylines, circles } = view({ draft: { type: 'public', points: [{ x: 1, y: 2 }, { x: 3, y: 4 }, { x: 5, y: 6 }] } });
    expect(polylines()).toHaveLength(1);
    expect(polylines()[0].getAttribute('points')).toBe('1,2 3,4 5,6');
    expect(polylines()[0].getAttribute('stroke-dasharray')).toBe('1 .6');
    expect(circles()).toHaveLength(3);
    expect(circles()[0].getAttribute('r')).toBe('.65');
    expect(circles()[0].getAttribute('fill')).toBe('#4c554c');
  });

  it('草稿不带标签（还没落定，不占图面）', () => {
    const { labels } = view({ items: [mark({ id: 1, type: 'boundary' })], draft: { type: 'public', points: [{ x: 1, y: 2 }] } });
    expect(labels()).toEqual(['活动边界 L1']);
  });
});
