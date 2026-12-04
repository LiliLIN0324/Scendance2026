// @vitest-environment jsdom
/**
 * 秋圃示范园平面图护栏（2026-12-05 第二十八批）。
 *
 * 为什么补：这张图是案例页唯一能点选展点的地方，坏掉的表现分两类——点不中（命中区/键盘失效），
 * 或者画错（方案 B 的支路没画、对比态没把 B02 圈出来、隐藏了边界却还描实线）。
 * 后一类不会报错，只是图不对，所以逐分支钉住。
 */
import { fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GardenPlan } from './garden-plan';
import { change, detour, flowers, garden, guidePoints, nodes, path, stockPoint, trees } from './garden-sample';

afterEach(() => {
  vi.restoreAllMocks();
});

/** 花盆簇是展点组的直接子组；展点自己那几条装饰弧线直接挂在展点组上，不算进来。 */
const flowerColors = (button: SVGGElement) => Array.from(button.querySelectorAll(':scope > g > path')).map(flower => flower.getAttribute('fill'));

function view(over: Partial<Parameters<typeof GardenPlan>[0]> = {}) {
  const select = vi.fn();
  const rendered = render(
    <GardenPlan selected="A01" select={select} version="A" compare={false} boundary={false} guideMoved={false} handoffRole={null} {...over} />,
  );
  const svg = rendered.container.querySelector('svg') as SVGSVGElement;
  return {
    ...rendered,
    select,
    svg,
    buttons: () => Array.from(svg.querySelectorAll('g[role="button"]')) as SVGGElement[],
    polylines: () => Array.from(svg.querySelectorAll('polyline')) as SVGPolylineElement[],
    circles: () => Array.from(svg.querySelectorAll('circle')) as SVGCircleElement[],
    rects: () => Array.from(svg.querySelectorAll('rect')) as SVGRectElement[],
    paths: () => Array.from(svg.querySelectorAll('path')) as SVGPathElement[],
  };
}

describe('GardenPlan 骨架', () => {
  it('画布就是园子尺寸，并给读屏起了名字', () => {
    const { svg } = view();
    expect(svg.getAttribute('viewBox')).toBe(`0 0 ${garden.width} ${garden.height}`);
    expect(svg.getAttribute('role')).toBe('group');
    expect(svg.getAttribute('aria-labelledby')).toBe('garden-plan-title');
    expect(svg.querySelector('title#garden-plan-title')?.textContent).toBe('秋圃示范园平面图，可选择三个展点');
  });

  it('底色 + 网格两张矩形铺满画布', () => {
    const { rects } = view();
    expect(rects()[0].getAttribute('width')).toBe('720');
    expect(rects()[0].getAttribute('height')).toBe('460');
    expect(rects()[1].getAttribute('fill')).toBe('url(#garden-grid)');
  });

  it('三样 defs 都在：网格、斜纹、裁剪框', () => {
    const { svg } = view();
    expect(svg.querySelector('pattern#garden-grid')).toBeTruthy();
    expect(svg.querySelector('pattern#garden-hatch')).toBeTruthy();
    expect(svg.querySelector('clipPath#garden-extent')).toBeTruthy();
  });
});

describe('GardenPlan 边界', () => {
  it('打开边界：深绿粗虚线', () => {
    const { paths } = view({ boundary: true });
    const outline = paths().find(item => item.getAttribute('stroke-dasharray') === '7 5');
    expect(outline).toBeTruthy();
    expect(outline!.getAttribute('stroke')).toBe('#425f42');
    expect(outline!.getAttribute('stroke-width')).toBe('2.5');
  });

  it('关掉边界：退成浅灰细实线', () => {
    const { paths } = view({ boundary: false });
    const outline = paths().find(item => item.getAttribute('fill') === '#d3dbc0');
    expect(outline!.getAttribute('stroke')).toBe('#a1ae8f');
    expect(outline!.getAttribute('stroke-width')).toBe('1.5');
    expect(outline!.getAttribute('stroke-dasharray')).toBeNull();
  });
});

describe('GardenPlan 园路与乔木', () => {
  it('主园路与支路各一条粗描边 + 一条细面（始终画）', () => {
    const { polylines } = view();
    const lines = polylines();
    expect(lines).toHaveLength(4);
    expect(lines[0].getAttribute('points')).toBe(detour.map(point => point.join(',')).join(' '));
    expect(lines[2].getAttribute('points')).toBe(path.map(point => point.join(',')).join(' '));
    expect(lines[0].getAttribute('stroke-width')).toBe('21');
    expect(lines[1].getAttribute('stroke-width')).toBe('17');
    expect(lines[2].getAttribute('stroke-width')).toBe('29');
    expect(lines[3].getAttribute('stroke-width')).toBe('24');
  });

  it('方案 B 对比时把支路叠成蓝色虚线（只有「对比 + B + 交接角色为空或第三组」）', () => {
    const dashed = (over: Parameters<typeof view>[0]) => view(over).polylines().filter(line => line.getAttribute('stroke') === '#3e6676');
    expect(dashed({ compare: true, version: 'B', handoffRole: null })).toHaveLength(1);
    expect(dashed({ compare: true, version: 'B', handoffRole: 2 })).toHaveLength(1);
    expect(dashed({ compare: true, version: 'B', handoffRole: 0 })).toHaveLength(0);
    expect(dashed({ compare: true, version: 'B', handoffRole: 1 })).toHaveLength(0);
    expect(dashed({ compare: true, version: 'A', handoffRole: null })).toHaveLength(0);
    expect(dashed({ compare: false, version: 'B', handoffRole: null })).toHaveLength(0);
  });

  it('每棵乔木一棵阴影 + 一个树冠 + 一个十字，且没有重复 key 告警', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { svg } = view();
    const treeGroups = Array.from(svg.querySelectorAll('g[clip-path] g[transform]')) as SVGGElement[];
    expect(treeGroups).toHaveLength(trees.length);
    for (const group of treeGroups) {
      expect(group.querySelectorAll('circle')).toHaveLength(2);
      expect(group.querySelectorAll('path')).toHaveLength(1);
    }
    expect(errors).not.toHaveBeenCalled();
  });
});

describe('GardenPlan 导视与交接角色', () => {
  it('导视牌按是否挪动落在两个取点之一', () => {
    for (const moved of [false, true]) {
      const { svg } = view({ guideMoved: moved });
      const [guideX, guideY] = guidePoints[Number(moved)]!;
      const marker = Array.from(svg.querySelectorAll('g[transform]')).find(item => item.getAttribute('transform') === `translate(${guideX - 10} ${guideY - 9})`);
      expect(marker).toBeTruthy();
      expect(Array.from(svg.querySelectorAll('text')).some(text => text.textContent === '导视')).toBe(true);
    }
  });

  it('角色一：画出从备花点出发的补货路线', () => {
    const { paths } = view({ handoffRole: 0 });
    const route = paths().find(item => item.getAttribute('stroke-dasharray') === '5 5');
    expect(route).toBeTruthy();
    expect(route!.getAttribute('d')!.startsWith(`M${stockPoint[0]} 318`)).toBe(true);
  });

  it('角色二：把变更单圈在 B02 上', () => {
    const { rects } = view({ handoffRole: 1 });
    const frame = rects().find(item => item.getAttribute('stroke') === '#884b32');
    expect(frame).toBeTruthy();
    expect(frame!.getAttribute('x')).toBe(String(change.node.x - 57));
    expect(frame!.getAttribute('y')).toBe(String(change.node.y - 48));
    expect(frame!.getAttribute('width')).toBe('114');
    expect(frame!.getAttribute('height')).toBe('96');
  });

  it('角色三：在南入口画一个虚线圈', () => {
    const { circles } = view({ handoffRole: 2 });
    const gate = circles().find(item => item.getAttribute('cx') === '79' && item.getAttribute('cy') === '409');
    expect(gate).toBeTruthy();
    expect(gate!.getAttribute('stroke-dasharray')).toBe('3 3');
  });

  it('没有交接角色：三种交接标记都不画', () => {
    const { paths, rects, circles } = view({ handoffRole: null });
    expect(paths().some(item => item.getAttribute('stroke-dasharray') === '5 5')).toBe(false);
    expect(rects().some(item => item.getAttribute('stroke') === '#884b32')).toBe(false);
    expect(circles().some(item => item.getAttribute('cx') === '79' && item.getAttribute('cy') === '409')).toBe(false);
  });
});

describe('GardenPlan 展点', () => {
  it('三个展点各是一颗可聚焦按钮，标签带编号与名称', () => {
    const { buttons } = view();
    expect(buttons()).toHaveLength(3);
    expect(buttons().map(button => button.getAttribute('aria-label'))).toEqual(nodes.map(node => `${node.id} ${node.name}`));
    expect(buttons().every(button => button.getAttribute('tabindex') === '0')).toBe(true);
    expect(buttons().map(button => button.getAttribute('transform'))).toEqual(nodes.map(node => `translate(${node.x} ${node.y})`));
  });

  it('点选与键盘（回车/空格）都把展点编号交出去，其它键不触发', () => {
    const { buttons, select } = view();
    fireEvent.click(buttons()[1]);
    expect(select).toHaveBeenCalledWith('B02');
    expect(fireEvent.keyDown(buttons()[2], { key: 'Enter' })).toBe(false);
    expect(fireEvent.keyDown(buttons()[2], { key: ' ' })).toBe(false);
    expect(select).toHaveBeenCalledTimes(3);
    fireEvent.keyDown(buttons()[0], { key: 'Tab' });
    expect(select).toHaveBeenCalledTimes(3);
  });

  it('选中的展点：aria-pressed 为 true，底板与编号牌都换成深色', () => {
    const { buttons } = view({ selected: 'B02' });
    expect(buttons().map(button => button.getAttribute('aria-pressed'))).toEqual(['false', 'true', 'false']);
    const plate = buttons()[1].querySelector('rect') as SVGRectElement;
    expect(plate.getAttribute('fill')).toBe('#eeead9');
    expect(plate.getAttribute('stroke')).toBe('#38563f');
    expect(plate.getAttribute('stroke-width')).toBe('3');
    expect((buttons()[1].querySelector('text') as SVGTextElement).getAttribute('fill')).toBe('#fff');
    expect((buttons()[0].querySelector('text') as SVGTextElement).getAttribute('fill')).toBe('#314d3b');
  });

  it('底板尺寸 = 展点米制尺寸 × 10，且以展点为中心', () => {
    const { buttons } = view();
    nodes.forEach((node, index) => {
      const plate = buttons()[index].querySelector('rect') as SVGRectElement;
      expect(plate.getAttribute('width')).toBe(String(node.width * 10));
      expect(plate.getAttribute('height')).toBe(String(node.depth * 10));
      expect(plate.getAttribute('x')).toBe(String(-node.width * 5));
      expect(plate.getAttribute('y')).toBe(String(-node.depth * 5));
    });
  });

  it('第三个展点（圆形剧场）底板是大圆角', () => {
    const { buttons } = view();
    expect(buttons().map(button => (button.querySelector('rect') as SVGRectElement).getAttribute('rx'))).toEqual(['9', '9', '23']);
  });

  it('每个展点的花盆簇数与样例数据一致', () => {
    const { buttons } = view();
    nodes.forEach((_node, index) => {
      expect(buttons()[index].querySelectorAll('g')).toHaveLength(flowers[index]!.length);
    });
  });

  it('平时花盆用展点自己的颜色', () => {
    const { buttons } = view({ compare: false });
    nodes.forEach((node, index) => {
      expect(new Set(flowerColors(buttons()[index]))).toEqual(new Set([node.color]));
    });
  });

  it('对比态只有 B02 的前五盆变色：方案 A 是旧色、B 是新色', () => {
    const oldColors = flowerColors(view({ compare: true, version: 'A' }).buttons()[1]);
    expect(oldColors.slice(0, 5)).toEqual(Array(5).fill('#956f5b'));
    expect(oldColors.slice(5).every(color => color === nodes[1].color)).toBe(true);
    const newColors = flowerColors(view({ compare: true, version: 'B' }).buttons()[1]);
    expect(newColors.slice(0, 5)).toEqual(Array(5).fill('#e9ad43'));
    expect(newColors.slice(5).every(color => color === nodes[1].color)).toBe(true);
  });

  it('对比态下 A01 与 C03 的花盆不变色', () => {
    const { buttons } = view({ compare: true, version: 'B' });
    for (const index of [0, 2]) {
      expect(new Set(flowerColors(buttons()[index]))).toEqual(new Set([nodes[index].color]));
    }
  });

  it('对比态在 B02 上叠一块变更标记：方案 A 斜纹、方案 B 虚线空框', () => {
    const hatch = view({ compare: true, version: 'A' }).buttons()[1].querySelectorAll('rect');
    const hatched = Array.from(hatch).find(item => item.getAttribute('fill') === 'url(#garden-hatch)') as SVGRectElement;
    expect(hatched).toBeTruthy();
    expect(hatched.getAttribute('stroke')).toBe('#884b32');
    expect(hatched.getAttribute('stroke-dasharray')).toBeNull();
    const frame = Array.from(view({ compare: true, version: 'B' }).buttons()[1].querySelectorAll('rect')).find(item => item.getAttribute('stroke') === '#647747') as SVGRectElement;
    expect(frame).toBeTruthy();
    expect(frame.getAttribute('fill')).toBe('none');
    expect(frame.getAttribute('stroke-dasharray')).toBe('4 3');
  });

  it('非对比态不画变更标记', () => {
    const { buttons } = view({ compare: false });
    expect(Array.from(buttons()[1].querySelectorAll('rect')).some(item => item.getAttribute('stroke') === '#647747' || item.getAttribute('fill') === 'url(#garden-hatch)')).toBe(false);
  });
});
