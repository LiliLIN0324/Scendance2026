// @vitest-environment jsdom
/**
 * 方案平面预览护栏（2026-12-05 第二十六批）。
 *
 * 为什么补：这是户外方案的只读小图，坏掉的表现全是「图看起来不对但没人报错」：
 * ① 分区标签被塞进窄条或凹形分区的空白里（`labelPosition` 的九点取样就是为了防这个）；
 * ② 已知障碍在边界不足三点时仍然画出来（会画到场地外）；
 * ③ 人行动线被画成虚线（看起来像车辆）；
 * ④ 选中态不给键盘用户同样的入口，或详情行的单位 / 数字格式漂掉。
 */
import { fireEvent, render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { planRouteKindLabels } from '../../../../supabase/functions/_shared/site-plan';
import { DESIGN_PREVIEW_HEIGHT, DESIGN_PREVIEW_WIDTH, type DesignPlanPreview } from '../lib/outdoor-design-preview';
import { OutdoorDesignPlanPreview } from './outdoor-design-plan-preview';

const ring = (x0: number, y0: number, x1: number, y1: number) => [
  { x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 },
];

function plan(overrides: Partial<DesignPlanPreview> = {}): DesignPlanPreview {
  return {
    boundary: ring(0, 0, 40, 20),
    scope: ring(2, 2, 38, 18),
    zones: [
      { id: 'z1', name: '签到区', points: ring(0, 0, 20, 20), color: '#AA0000', areaM2: 400, facilityCount: 2 },
      { id: 'z2', name: '观众区', points: ring(20, 0, 40, 20), color: '#00AA00', areaM2: 400.04, facilityCount: 0 },
    ],
    routes: [
      { id: 'r1', name: '主通道', points: [{ x: 0, y: 10 }, { x: 40, y: 10 }], color: '#0000AA', kind: 'pedestrian', lengthM: 40 },
      { id: 'r2', name: '后勤线', points: [{ x: 5, y: 0 }, { x: 5, y: 20 }], color: '#AA00AA', kind: 'service', lengthM: 20 },
    ],
    nodes: [
      { id: 'n1', position: { x: 0, y: 10 }, name: '北门', verified: true },
      { id: 'n2', position: { x: 40, y: 10 }, name: '南门', verified: false },
    ],
    ...overrides,
  };
}

function view(overrides: Partial<DesignPlanPreview> = {}, props: { frames?: readonly DesignPlanPreview[]; onLocateZone?: (id: string) => void } = {}) {
  const rendered = render(<OutdoorDesignPlanPreview plan={plan(overrides)} {...props} />);
  const section = rendered.container.querySelector('.oddrc-preview') as HTMLElement;
  const svg = rendered.container.querySelector('svg.oddrc-map') as SVGElement;
  const keys = () => Array.from(rendered.container.querySelectorAll('.oddrc-map-key')) as HTMLButtonElement[];
  const detail = () => rendered.container.querySelector('.oddrc-map-detail [role="status"]') as HTMLElement | null;
  return { ...rendered, section, svg, keys, detail };
}

describe('OutdoorDesignPlanPreview 骨架', () => {
  it('空方案（没有任何点）不渲染任何东西', () => {
    const { container } = render(
      <OutdoorDesignPlanPreview plan={{ boundary: [], scope: [], zones: [], routes: [], nodes: [] }} />,
    );
    expect(container.innerHTML).toBe('');
  });

  it('是一块带读屏名的区域，地图本身对读屏隐藏（键盘走下面的按钮）', () => {
    const { section, svg } = view();
    expect(section.getAttribute('aria-label')).toBe('方案平面预览');
    expect(svg.getAttribute('aria-hidden')).toBe('true');
    expect(svg.getAttribute('viewBox')).toBe(`0 0 ${DESIGN_PREVIEW_WIDTH} ${DESIGN_PREVIEW_HEIGHT}`);
  });

  it('指北针固定在右上角', () => {
    const { svg } = view();
    const north = svg.querySelector('.oddrc-map-north') as SVGElement;
    expect(north.textContent).toBe('↑ 北');
    expect(north.getAttribute('x')).toBe(String(DESIGN_PREVIEW_WIDTH - 17));
    expect(north.getAttribute('text-anchor')).toBe('end');
  });

  it('边界与可用范围各画一个多边形；点数不足三点就不画', () => {
    const full = view();
    expect(full.container.querySelector('[data-testid="design-map-boundary"]')).not.toBeNull();
    expect(full.svg.querySelector('.oddrc-map-scope')).not.toBeNull();
    const thin = view({ boundary: [{ x: 0, y: 0 }, { x: 1, y: 1 }], scope: [{ x: 0, y: 0 }, { x: 1, y: 1 }] });
    expect(thin.container.querySelector('[data-testid="design-map-boundary"]')).toBeNull();
    expect(thin.svg.querySelector('.oddrc-map-scope')).toBeNull();
  });

  it('分区按自己的颜色填充与描边', () => {
    const { svg } = view();
    const zone = svg.querySelector('[data-testid="design-map-zone-z1"]') as SVGElement;
    expect(zone.getAttribute('fill')).toBe('#AA0000');
    expect(zone.getAttribute('stroke')).toBe('#AA0000');
    expect(zone.getAttribute('class')).toBe('oddrc-map-zone');
  });

  it('人行动线是实线，车辆 / 后勤是虚线（图例同样口径）', () => {
    const { svg, container } = view();
    const routes = Array.from(svg.querySelectorAll('.oddrc-map-route')) as SVGElement[];
    expect(routes[0].getAttribute('stroke-dasharray')).toBeNull();
    expect(routes[1].getAttribute('stroke-dasharray')).toBe('5 3');
    const legendLines = Array.from(container.querySelectorAll('.oddrc-map-key line')) as SVGElement[];
    expect(legendLines[0].getAttribute('stroke-dasharray')).toBeNull();
    expect(legendLines[1].getAttribute('stroke-dasharray')).toBe('4 2');
  });

  it('每条动线有一条看不见的加宽命中线（好点）', () => {
    const { svg } = view();
    expect(svg.querySelectorAll('.oddrc-map-route-hit')).toHaveLength(2);
  });

  it('出入口：已确认的标 data-verified，未确认的不标', () => {
    const { svg } = view();
    const circles = Array.from(svg.querySelectorAll('circle.oddrc-map-node')) as SVGElement[];
    expect(circles[0].getAttribute('data-verified')).toBe('true');
    expect(circles[1].getAttribute('data-verified')).toBeNull();
    expect(circles[0].getAttribute('r')).toBe('3.5');
  });
});

describe('OutdoorDesignPlanPreview 分区标签', () => {
  it('放得下就写在分区正中', () => {
    const { svg } = view();
    const label = svg.querySelector('.oddrc-map-label') as SVGElement;
    expect(label.textContent).toBe('签到区');
    expect(label.getAttribute('text-anchor')).toBe('middle');
    expect(label.getAttribute('dominant-baseline')).toBe('central');
  });

  it('太窄的分区不写标签（会溢出到隔壁）', () => {
    const { svg } = view({
      zones: [{ id: 'z1', name: '签到区', points: ring(0, 0, 1, 20), color: '#AA0000', areaM2: 20, facilityCount: 0 }],
    });
    expect(svg.querySelector('.oddrc-map-label')).toBeNull();
  });

  it('太矮的分区不写标签', () => {
    const { svg } = view({
      zones: [{ id: 'z1', name: '签到区', points: ring(0, 0, 20, 1), color: '#AA0000', areaM2: 20, facilityCount: 0 }],
    });
    expect(svg.querySelector('.oddrc-map-label')).toBeNull();
  });

  it('凹形分区：标签会落进空白里就不写', () => {
    const { svg } = view({
      zones: [{
        id: 'z1',
        name: '签到区',
        // L 形：外接矩形中心落在空白处。
        points: [
          { x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 5 }, { x: 5, y: 5 }, { x: 5, y: 20 }, { x: 0, y: 20 },
        ],
        color: '#AA0000',
        areaM2: 175,
        facilityCount: 0,
      }],
    });
    expect(svg.querySelector('.oddrc-map-label')).toBeNull();
  });

  it('英文名按半角宽度算，比同字数的中文名更容易放进去', () => {
    // 取一个投影后约 28 px 宽的窄分区：半角两字（需 22 px）放得下，全角两字（需 32 px）放不下。
    const ascii = view({
      zones: [{ id: 'z1', name: 'AB', points: ring(0, 0, 4, 20), color: '#AA0000', areaM2: 80, facilityCount: 0 }],
    });
    expect(ascii.svg.querySelector('.oddrc-map-label')).not.toBeNull();
    const cjk = view({
      zones: [{ id: 'z1', name: '签到', points: ring(0, 0, 4, 20), color: '#AA0000', areaM2: 80, facilityCount: 0 }],
    });
    expect(cjk.svg.querySelector('.oddrc-map-label')).toBeNull();
  });
});

describe('OutdoorDesignPlanPreview 已知障碍', () => {
  const obstacle = ring(10, 5, 15, 10);

  it('有边界时：画斜纹多边形、用边界裁剪，并出「已知障碍」图例', () => {
    const { svg, container } = view({ routeObstacles: [obstacle] });
    const obstacles = svg.querySelectorAll('[data-testid="design-map-obstacle"]');
    expect(obstacles).toHaveLength(1);
    expect((obstacles[0] as SVGElement).getAttribute('fill')).toMatch(/^url\(#.*-hatch\)$/);
    const clip = svg.querySelector('clipPath polygon') as SVGElement;
    expect(clip.getAttribute('points')).toBe((svg.querySelector('[data-testid="design-map-boundary"]') as SVGElement).getAttribute('points'));
    expect(container.querySelector('.oddrc-map-obstacle-key')?.textContent).toContain('已知障碍');
  });

  it('边界不足三点：不画障碍也不出图例（画了会落到场地外）', () => {
    const { svg, container } = view({ boundary: [{ x: 0, y: 0 }, { x: 1, y: 1 }], routeObstacles: [obstacle] });
    expect(svg.querySelectorAll('[data-testid="design-map-obstacle"]')).toHaveLength(0);
    expect(container.querySelector('.oddrc-map-obstacle-key')).toBeNull();
  });

  it('没有障碍数据：不出斜纹定义也不出图例', () => {
    const { svg, container } = view();
    expect(svg.querySelector('pattern')).toBeNull();
    expect(container.querySelector('.oddrc-map-obstacle-key')).toBeNull();
  });
});

describe('OutdoorDesignPlanPreview 选中与详情', () => {
  it('没选中时没有详情行', () => {
    expect(view().detail()).toBeNull();
  });

  it('点分区：详情是面积与件数，数字最多一位小数', () => {
    const { keys, detail } = view();
    fireEvent.click(keys()[0]);
    expect(detail()?.textContent).toBe('400 ㎡ · 2 件');
    fireEvent.click(keys()[1]);
    expect(detail()?.textContent).toBe('400 ㎡ · 0 件');
  });

  it('大数字按千分位、保留一位小数', () => {
    const { keys, detail } = view({
      zones: [{ id: 'z1', name: '签到区', points: ring(0, 0, 20, 20), color: '#AA0000', areaM2: 1234.56, facilityCount: 3 }],
    });
    fireEvent.click(keys()[0]);
    expect(detail()?.textContent).toBe('1,234.6 ㎡ · 3 件');
  });

  it('点动线：详情是类型与长度（类型文案用生产 planRouteKindLabels）', () => {
    const { keys, detail } = view();
    fireEvent.click(keys()[2]);
    expect(detail()?.textContent).toBe(`${planRouteKindLabels.pedestrian} · 40 m`);
    fireEvent.click(keys()[3]);
    expect(detail()?.textContent).toBe(`${planRouteKindLabels.service} · 20 m`);
  });

  it('点出入口：已确认 / 待现场核对两态', () => {
    const { keys, detail } = view();
    fireEvent.click(keys()[4]);
    expect(detail()?.textContent).toBe('出入口已确认');
    fireEvent.click(keys()[5]);
    expect(detail()?.textContent).toBe('出入口待现场核对');
  });

  it('图例按钮的读屏名与按下态', () => {
    const { keys } = view();
    expect(keys().map(key => key.getAttribute('aria-label'))).toEqual([
      '查看分区：签到区', '查看分区：观众区', '查看动线：主通道', '查看动线：后勤线', '查看出入口：北门', '查看出入口：南门',
    ]);
    expect(keys().every(key => key.getAttribute('aria-pressed') === 'false')).toBe(true);
    fireEvent.click(keys()[0]);
    expect(keys()[0].getAttribute('aria-pressed')).toBe('true');
  });

  it('再点一次取消选中', () => {
    const { keys, detail } = view();
    fireEvent.click(keys()[0]);
    fireEvent.click(keys()[0]);
    expect(keys()[0].getAttribute('aria-pressed')).toBe('false');
    expect(detail()).toBeNull();
  });

  it('换一类选中时，上一类的选中态清掉', () => {
    const { keys, svg } = view();
    fireEvent.click(keys()[0]);
    fireEvent.click(keys()[2]);
    expect(keys()[0].getAttribute('aria-pressed')).toBe('false');
    expect(keys()[2].getAttribute('aria-pressed')).toBe('true');
    expect(svg.querySelector('[data-testid="design-map-zone-z1"]')?.getAttribute('data-selected')).toBeNull();
  });

  it('地图上点分区与点图例等价；选中时多边形带 data-selected', () => {
    const { svg, keys, detail } = view();
    fireEvent.click(svg.querySelector('[data-testid="design-map-zone-z2"]') as SVGElement);
    expect(keys()[1].getAttribute('aria-pressed')).toBe('true');
    expect((svg.querySelector('[data-testid="design-map-zone-z2"]') as SVGElement).getAttribute('data-selected')).toBe('true');
    expect(detail()?.textContent).toBe('400 ㎡ · 0 件');
  });

  it('选中的出入口圆点放大', () => {
    const { keys, svg } = view();
    fireEvent.click(keys()[4]);
    const circles = Array.from(svg.querySelectorAll('circle.oddrc-map-node')) as SVGElement[];
    expect(circles[0].getAttribute('r')).toBe('5');
    expect(circles[1].getAttribute('r')).toBe('3.5');
  });

  it('「在画布定位」只对选中的分区出现，并把分区 id 交出去', () => {
    const onLocateZone = vi.fn();
    const { keys, container } = view({}, { onLocateZone });
    expect(container.querySelector('.btn-outline')).toBeNull();
    fireEvent.click(keys()[0]);
    fireEvent.click(container.querySelector('.btn-outline') as HTMLButtonElement);
    expect(onLocateZone).toHaveBeenCalledWith('z1');
    fireEvent.click(keys()[2]);
    expect(container.querySelector('.btn-outline')).toBeNull();
  });

  it('不传 onLocateZone 时选了分区也没有定位按钮', () => {
    const { keys, container } = view();
    fireEvent.click(keys()[0]);
    expect(container.querySelector('.btn-outline')).toBeNull();
  });
});

describe('OutdoorDesignPlanPreview A/B 两稿', () => {
  it('传了 frames 就按两稿一起取景，边界不会在切换时跳', () => {
    const alone = view();
    const other = plan({ boundary: ring(0, 0, 80, 20), zones: [], routes: [], nodes: [] });
    const together = view({}, { frames: [plan(), other] });
    const alonePoints = (alone.svg.querySelector('[data-testid="design-map-boundary"]') as SVGElement).getAttribute('points');
    const togetherPoints = (together.svg.querySelector('[data-testid="design-map-boundary"]') as SVGElement).getAttribute('points');
    expect(togetherPoints).not.toBe(alonePoints);
    // 更大的那份也被收进画布里：它的边界点全部落在 viewBox 内。
    const values = (togetherPoints as string).split(/[ ,]/).map(Number);
    expect(Math.min(...values)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...values)).toBeLessThanOrEqual(DESIGN_PREVIEW_WIDTH);
  });

  it('画的是当前 plan 的内容，不是 frames 里的另一稿', () => {
    const other = plan({ zones: [{ id: 'z9', name: '别稿', points: ring(0, 0, 5, 5), color: '#123456', areaM2: 25, facilityCount: 0 }] });
    const { svg } = view({}, { frames: [plan(), other] });
    expect(svg.querySelector('[data-testid="design-map-zone-z1"]')).not.toBeNull();
    expect(svg.querySelector('[data-testid="design-map-zone-z9"]')).toBeNull();
  });
});
