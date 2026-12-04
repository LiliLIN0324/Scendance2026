// @vitest-environment jsdom
/**
 * 玉泉鱼跃摊位试排页护栏（2026-12-05 第二十九批）。
 *
 * 为什么补：这一页是「真实场地试排」演示入口，逻辑全在交互里——
 * 摆放 / 拖动 / 方向键微调 / 旋转 / 移除 / 存档 / 导出 / 手绘图层。
 * 坏掉的表现都是静默的：拖不动、方向键没反应、存档读不回来、导出的表少了检查列、
 * 闭合图层两点就能「完成」。这类只有把指针与键盘事件真打进去才抓得到。
 *
 * jsdom 缺三样东西，这里补齐（只在文件内，不进全局 setup）：
 * `getScreenCTM`（指针换算到图纸坐标）、`DOMPoint`、`setPointerCapture`。
 * 换算按恒等处理，所以测试里的 clientX / clientY 就是图纸米制坐标。
 */
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryStorage } from '@/lib/test-support-memory-storage';
import { boothTypes, hallMarker, mainPool, photoSources, points, site, type Booth } from './yuquan-data';
import { YuquanPlanner } from './yuquan-planner';

const STORAGE = 'scendance-yuquan-traced-v2';

class FakePointerEvent extends MouseEvent {
  pointerId: number;
  isPrimary: boolean;
  constructor(type: string, init: PointerEventInit = {}) {
    super(type, init);
    this.pointerId = init.pointerId ?? 1;
    this.isPrimary = init.isPrimary ?? true;
  }
}

class FakeDOMPoint {
  x: number;
  y: number;
  constructor(x = 0, y = 0) {
    this.x = x;
    this.y = y;
  }
  matrixTransform() {
    return { x: this.x, y: this.y };
  }
}

let mem: MemoryStorage;
const downloads: string[] = [];
const blobs: Blob[] = [];

beforeAll(() => {
  Object.defineProperty(SVGSVGElement.prototype, 'getScreenCTM', { value: () => ({ inverse: () => ({}) }), configurable: true, writable: true });
  Object.defineProperty(Element.prototype, 'setPointerCapture', { value: () => {}, configurable: true, writable: true });
});

beforeEach(() => {
  mem = new MemoryStorage();
  vi.stubGlobal('Storage', MemoryStorage);
  vi.stubGlobal('localStorage', mem);
  Object.defineProperty(window, 'localStorage', { value: mem, configurable: true, writable: true });
  vi.stubGlobal('PointerEvent', FakePointerEvent);
  vi.stubGlobal('DOMPoint', FakeDOMPoint);
  downloads.length = 0;
  blobs.length = 0;
  vi.spyOn(URL, 'createObjectURL').mockImplementation((blob: Blob | MediaSource) => {
    blobs.push(blob as Blob);
    return 'blob:mock';
  });
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    downloads.push(this.download);
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const booth = (over: Partial<Booth> = {}): Booth => ({ id: 1, type: 'desk', x: 20, y: 20, rotated: false, ...over });

function seed(booths: Booth[]) {
  mem.setItem(STORAGE, JSON.stringify(booths));
}

function view() {
  const rendered = render(<YuquanPlanner />);
  const svg = rendered.container.querySelector('svg') as SVGSVGElement;
  return {
    ...rendered,
    svg,
    boothGroups: () => Array.from(svg.querySelectorAll('g[data-booth]')) as SVGGElement[],
    typeButtons: () => within(screen.getByRole('group', { name: '选择要摆放的摊位' })).getAllByRole('button'),
    boothList: () => within(screen.getByRole('group', { name: '已摆摊位' })).queryAllByRole('button'),
    drawButtons: () => within(screen.getByRole('group', { name: '绘制规划图层' })).getAllByRole('button'),
    layerButtons: () => within(screen.getByRole('group', { name: '显示规划图层' })).getAllByRole('button'),
    sourceButtons: () => within(screen.getByRole('group', { name: '定位现场资料' })).getAllByRole('button'),
    selection: () => screen.queryByText(/图上中心 X/),
  };
}

const pointer = (init: PointerEventInit & { clientX: number; clientY: number }) => ({ button: 0, isPrimary: true, pointerId: 1, ...init });

describe('首屏与存档', () => {
  it('没有存档：一开始没有摊位，导出按钮不可用', () => {
    const { boothGroups, boothList, typeButtons } = view();
    expect(boothGroups()).toHaveLength(0);
    expect(boothList()).toHaveLength(0);
    expect(typeButtons()).toHaveLength(boothTypes.length);
    expect(typeButtons().every(button => !(button as HTMLButtonElement).disabled)).toBe(true);
    expect((screen.getByRole('button', { name: '导出摊位表' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('自动保存在此浏览器')).toBeTruthy();
  });

  it('规格按钮写清尺寸', () => {
    const { typeButtons } = view();
    boothTypes.forEach((spec, index) => {
      expect(typeButtons()[index].textContent).toContain(`${spec.width} × ${spec.height} 米`);
    });
  });

  it('有存档：读回来并选中第一个', () => {
    seed([booth({ id: 3, type: 'stall', x: 30, y: 40 }), booth({ id: 5, type: 'sign', x: 60, y: 70 })]);
    const { boothGroups, boothList, selection } = view();
    expect(boothGroups()).toHaveLength(2);
    expect(boothList().map(button => button.textContent)).toEqual(['B03 标准摊位', 'B05 导视']);
    expect(boothGroups()[0].getAttribute('aria-pressed')).toBe('true');
    expect(selection()?.textContent).toContain('图上中心 X 30.0 / Y 40.0 米');
  });

  it('存档里的摊位按 placeAt 归一（越界坐标被夹回场地内）', () => {
    seed([booth({ id: 1, type: 'desk', x: -50, y: 500 })]);
    const { selection } = view();
    expect(selection()?.textContent).toContain('图上中心 X 1.0 / Y 112.0 米');
  });

  it('存档是坏 JSON：读不出来，原存档不被覆盖，并提示改动后会覆盖', () => {
    mem.setItem(STORAGE, '{oops');
    const { boothGroups } = view();
    expect(boothGroups()).toHaveLength(0);
    // 读不出来的存档先留着，别拿空列表盖掉它（那是丢用户数据）。
    expect(mem.getItem(STORAGE)).toBe('{oops');
    expect(screen.getByText('上次的摊位存档读不出来，原存档先保留；改动后会覆盖。')).toBeTruthy();
    expect(screen.queryByText('浏览器无法保存，可导出清单。')).toBeNull();
    expect(screen.queryByText('自动保存在此浏览器')).toBeNull();
  });

  it('存档是坏 JSON：用户真的改动后才覆盖原存档，提示随之消失', () => {
    mem.setItem(STORAGE, '{oops');
    const { svg, typeButtons, boothGroups } = view();
    fireEvent.click(typeButtons()[0]);
    fireEvent.pointerDown(svg, pointer({ clientX: 30.2, clientY: 40.4 }));
    expect(boothGroups()).toHaveLength(1);
    const stored = JSON.parse(mem.getItem(STORAGE) as string) as Booth[];
    expect(stored).toHaveLength(1);
    expect(stored[0]!.id).toBe(1);
    expect(screen.queryByText('上次的摊位存档读不出来，原存档先保留；改动后会覆盖。')).toBeNull();
    expect(screen.getByText('自动保存在此浏览器')).toBeTruthy();
  });

  it('存档能解析但不是数组：同样先保留原存档并提示', () => {
    mem.setItem(STORAGE, '{"a":1}');
    const { boothGroups } = view();
    expect(boothGroups()).toHaveLength(0);
    expect(mem.getItem(STORAGE)).toBe('{"a":1}');
    expect(screen.getByText('上次的摊位存档读不出来，原存档先保留；改动后会覆盖。')).toBeTruthy();
  });

  it('存档里某条摊位字段不合法：同样先保留原存档并提示', () => {
    const raw = JSON.stringify([{ id: 1, type: 'nope', x: 10, y: 10, rotated: false }]);
    mem.setItem(STORAGE, raw);
    const { boothGroups } = view();
    expect(boothGroups()).toHaveLength(0);
    expect(mem.getItem(STORAGE)).toBe(raw);
    expect(screen.getByText('上次的摊位存档读不出来，原存档先保留；改动后会覆盖。')).toBeTruthy();
  });

  it('坏存档 + 写盘也失败：提示存不下优先，原存档仍在', () => {
    mem.setItem(STORAGE, '{oops');
    mem.setItem = () => {
      throw new Error('quota');
    };
    const { svg, typeButtons } = view();
    fireEvent.click(typeButtons()[0]);
    fireEvent.pointerDown(svg, pointer({ clientX: 30, clientY: 40 }));
    expect(screen.getByText('浏览器无法保存，可导出清单。')).toBeTruthy();
    expect(mem.getItem(STORAGE)).toBe('{oops');
  });

  it('改动后自动写回本机存档', () => {
    seed([booth({ id: 1, type: 'desk', x: 20, y: 20 })]);
    const { boothGroups } = view();
    fireEvent.keyDown(boothGroups()[0], { key: 'ArrowRight' });
    const stored = JSON.parse(mem.getItem(STORAGE) as string) as Booth[];
    expect(stored).toEqual([{ id: 1, type: 'desk', x: 20.5, y: 20, rotated: false }]);
  });

  it('写盘失败：提示存不下', () => {
    seed([booth()]);
    mem.setItem = () => {
      throw new Error('quota');
    };
    view();
    expect(screen.getByText('浏览器无法保存，可导出清单。')).toBeTruthy();
  });

  it('摆满 100 个：规格按钮全部停用', () => {
    seed(Array.from({ length: 100 }, (_item, index) => booth({ id: index + 1, x: 20 + (index % 10), y: 20 + Math.floor(index / 10) })));
    const { typeButtons } = view();
    expect(typeButtons().every(button => (button as HTMLButtonElement).disabled)).toBe(true);
    expect(screen.getByText('100 个')).toBeTruthy();
  });
});

describe('摆放', () => {
  it('点规格进入摆放态：状态行换句、出现取消', () => {
    const { typeButtons } = view();
    fireEvent.click(typeButtons()[0]);
    expect(typeButtons()[0].getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByText('点击平面放下摊位。')).toBeTruthy();
    expect(screen.getByRole('button', { name: '取消摆放' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '取消摆放' }));
    expect(screen.getByText(/选规格后点击地图摆放/)).toBeTruthy();
    expect(typeButtons()[0].getAttribute('aria-pressed')).toBe('false');
  });

  it('摆放态点图：落一个新摊位并选中，退出摆放态', () => {
    const { svg, typeButtons, boothGroups, selection } = view();
    fireEvent.click(typeButtons()[1]);
    fireEvent.pointerDown(svg, pointer({ clientX: 30.2, clientY: 40.4 }));
    expect(boothGroups()).toHaveLength(1);
    expect(boothGroups()[0].getAttribute('aria-label')).toBe('图上 B01 标准摊位');
    expect(boothGroups()[0].getAttribute('aria-pressed')).toBe('true');
    expect(selection()?.textContent).toContain('图上中心 X 30.0 / Y 40.5 米');
    expect(typeButtons()[1].getAttribute('aria-pressed')).toBe('false');
  });

  it('新摊位编号接在现有最大编号之后', () => {
    seed([booth({ id: 7, type: 'desk', x: 20, y: 20 })]);
    const { svg, typeButtons, boothGroups } = view();
    fireEvent.click(typeButtons()[0]);
    fireEvent.pointerDown(svg, pointer({ clientX: 60, clientY: 60 }));
    expect(boothGroups().map(group => group.getAttribute('aria-label'))).toEqual(['图上 B07 服务台', '图上 B08 服务台']);
  });

  it('落在图外的点被夹回场地内', () => {
    const { svg, typeButtons, selection } = view();
    fireEvent.click(typeButtons()[0]);
    fireEvent.pointerDown(svg, pointer({ clientX: -10, clientY: 300 }));
    expect(selection()?.textContent).toContain('图上中心 X 1.0 / Y 112.0 米');
  });
});

describe('拖动', () => {
  it('按住摊位拖走：位置跟手并吸附 0.5 米网格', () => {
    seed([booth({ id: 1, type: 'desk', x: 20, y: 20 })]);
    const { svg, boothGroups, selection } = view();
    fireEvent.pointerDown(boothGroups()[0], pointer({ clientX: 20, clientY: 20 }));
    fireEvent.pointerMove(svg, pointer({ clientX: 40.3, clientY: 30.2 }));
    expect(selection()?.textContent).toContain('图上中心 X 40.5 / Y 30.0 米');
    fireEvent.pointerUp(svg, pointer({ clientX: 40.3, clientY: 30.2 }));
    fireEvent.pointerMove(svg, pointer({ clientX: 80, clientY: 80 }));
    expect(selection()?.textContent).toContain('图上中心 X 40.5 / Y 30.0 米');
  });

  it('按住时记住抓取偏移（抓边角拖动不会跳）', () => {
    seed([booth({ id: 1, type: 'desk', x: 20, y: 20 })]);
    const { svg, boothGroups, selection } = view();
    fireEvent.pointerDown(boothGroups()[0], pointer({ clientX: 21, clientY: 21 }));
    fireEvent.pointerMove(svg, pointer({ clientX: 31, clientY: 31 }));
    expect(selection()?.textContent).toContain('图上中心 X 30.0 / Y 30.0 米');
  });

  it('拖动会锁住指针', () => {
    seed([booth()]);
    const capture = vi.spyOn(Element.prototype, 'setPointerCapture');
    const { boothGroups } = view();
    fireEvent.pointerDown(boothGroups()[0], pointer({ clientX: 20, clientY: 20, pointerId: 7 }));
    expect(capture).toHaveBeenCalledWith(7);
  });

  it('非主指针或非左键不开始拖动', () => {
    seed([booth()]);
    const { svg, boothGroups, selection } = view();
    fireEvent.pointerDown(boothGroups()[0], pointer({ clientX: 20, clientY: 20, isPrimary: false }));
    fireEvent.pointerMove(svg, pointer({ clientX: 60, clientY: 60, isPrimary: false }));
    expect(selection()?.textContent).toContain('图上中心 X 20.0 / Y 20.0 米');
    fireEvent.pointerDown(boothGroups()[0], pointer({ clientX: 20, clientY: 20, button: 1 }));
    fireEvent.pointerMove(svg, pointer({ clientX: 60, clientY: 60, button: 1 }));
    expect(selection()?.textContent).toContain('图上中心 X 20.0 / Y 20.0 米');
  });

  it('别的指针移动不影响当前拖动', () => {
    seed([booth()]);
    const { svg, boothGroups, selection } = view();
    fireEvent.pointerDown(boothGroups()[0], pointer({ clientX: 20, clientY: 20, pointerId: 1 }));
    fireEvent.pointerMove(svg, pointer({ clientX: 60, clientY: 60, pointerId: 2 }));
    expect(selection()?.textContent).toContain('图上中心 X 20.0 / Y 20.0 米');
  });

  it('在空白处按下不选中也不拖动', () => {
    seed([booth()]);
    const { svg, selection } = view();
    fireEvent.pointerDown(svg, pointer({ clientX: 90, clientY: 90 }));
    fireEvent.pointerMove(svg, pointer({ clientX: 100, clientY: 100 }));
    expect(selection()?.textContent).toContain('图上中心 X 20.0 / Y 20.0 米');
  });
});

describe('键盘微调与选中', () => {
  it('四个方向键各挪 0.5 米并吃掉默认行为', () => {
    seed([booth({ id: 1, type: 'desk', x: 20, y: 20 })]);
    const { boothGroups, selection } = view();
    const group = boothGroups()[0];
    expect(fireEvent.keyDown(group, { key: 'ArrowLeft' })).toBe(false);
    expect(selection()?.textContent).toContain('X 19.5 / Y 20.0');
    fireEvent.keyDown(group, { key: 'ArrowUp' });
    expect(selection()?.textContent).toContain('X 19.5 / Y 19.5');
    fireEvent.keyDown(group, { key: 'ArrowDown' });
    expect(selection()?.textContent).toContain('X 19.5 / Y 20.0');
    fireEvent.keyDown(group, { key: 'ArrowRight' });
    expect(selection()?.textContent).toContain('X 20.0 / Y 20.0');
  });

  it('回车与空格只选中不移动，其它键什么都不做', () => {
    seed([booth({ id: 1, type: 'desk', x: 20, y: 20 }), booth({ id: 2, type: 'desk', x: 60, y: 60 })]);
    const { boothGroups, selection } = view();
    fireEvent.keyDown(boothGroups()[1], { key: 'Enter' });
    expect(boothGroups()[1].getAttribute('aria-pressed')).toBe('true');
    expect(selection()?.textContent).toContain('X 60.0 / Y 60.0');
    fireEvent.keyDown(boothGroups()[1], { key: ' ' });
    fireEvent.keyDown(boothGroups()[1], { key: 'a' });
    expect(selection()?.textContent).toContain('X 60.0 / Y 60.0');
  });

  it('点列表按钮选中并退出摆放态', () => {
    seed([booth({ id: 1, type: 'desk', x: 20, y: 20 }), booth({ id: 2, type: 'stall', x: 60, y: 60 })]);
    const { boothList, typeButtons, boothGroups } = view();
    fireEvent.click(typeButtons()[0]);
    fireEvent.click(boothList()[1]);
    expect(typeButtons()[0].getAttribute('aria-pressed')).toBe('false');
    expect(boothGroups()[1].getAttribute('aria-pressed')).toBe('true');
  });
});

describe('选中面板', () => {
  it('显示尺寸、中心坐标与待核提示', () => {
    seed([booth({ id: 1, type: 'double', x: 20, y: 20 })]);
    view();
    expect(screen.getByText('B01 · 6 × 3 米')).toBeTruthy();
    expect(screen.getByText('图上中心 X 20.0 / Y 20.0 米')).toBeTruthy();
    expect(screen.getByText('现场可用范围待核')).toBeTruthy();
  });

  it('四个方向按钮的读屏名与效果', () => {
    seed([booth({ id: 1, type: 'desk', x: 20, y: 20 })]);
    view();
    const move = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
    move('向左移动 0.5 米');
    expect(screen.getByText('图上中心 X 19.5 / Y 20.0 米')).toBeTruthy();
    move('向上移动 0.5 米');
    expect(screen.getByText('图上中心 X 19.5 / Y 19.5 米')).toBeTruthy();
    move('向下移动 0.5 米');
    expect(screen.getByText('图上中心 X 19.5 / Y 20.0 米')).toBeTruthy();
    move('向右移动 0.5 米');
    expect(screen.getByText('图上中心 X 20.0 / Y 20.0 米')).toBeTruthy();
  });

  it('旋转 90°：宽高互换，位置不动', () => {
    seed([booth({ id: 1, type: 'double', x: 20, y: 20 })]);
    view();
    fireEvent.click(screen.getByRole('button', { name: '旋转 90°' }));
    expect(screen.getByText('B01 · 3 × 6 米')).toBeTruthy();
    expect(screen.getByText('图上中心 X 20.0 / Y 20.0 米')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '旋转 90°' }));
    expect(screen.getByText('B01 · 6 × 3 米')).toBeTruthy();
  });

  it('移除：列表少一条，选中面板消失', () => {
    seed([booth({ id: 1, type: 'desk', x: 20, y: 20 }), booth({ id: 2, type: 'desk', x: 60, y: 60 })]);
    const { boothGroups, boothList, selection } = view();
    fireEvent.click(screen.getByRole('button', { name: '移除' }));
    expect(boothGroups()).toHaveLength(1);
    expect(boothList()).toHaveLength(1);
    expect(selection()).toBeNull();
  });

  it('压在主池上：图上变红并提示与已转绘水面重叠', () => {
    const center = {
      x: mainPool.reduce((sum, point) => sum + point.x, 0) / mainPool.length,
      y: mainPool.reduce((sum, point) => sum + point.y, 0) / mainPool.length,
    };
    seed([booth({ id: 1, type: 'desk', x: Math.round(center.x * 2) / 2, y: Math.round(center.y * 2) / 2 })]);
    const { svg } = view();
    expect(screen.getByText('与已转绘水面重叠')).toBeTruthy();
    const rect = svg.querySelector('g[data-booth] rect:not([fill="transparent"])') as SVGRectElement;
    expect(rect.getAttribute('fill')).toBe('#a3553d');
  });

  it('两个摊位压在一起：两边都变红，选中面板提示当前这摊、另起一行列出另一摊', () => {
    seed([booth({ id: 1, type: 'desk', x: 20, y: 20 }), booth({ id: 2, type: 'desk', x: 21, y: 21 })]);
    const { svg } = view();
    // 2026-12-05 第三十四批：不再只有选中那摊有字——另一摊在「其他要调整的摊位」里各给一句。
    expect(screen.getAllByText('与其他摊位重叠')).toHaveLength(2);
    const others = screen.getByRole('list', { name: '其他要调整的摊位' });
    expect(within(others).getByRole('button', { name: 'B02' })).toBeTruthy();
    const rects = Array.from(svg.querySelectorAll('g[data-booth] rect:not([fill="transparent"])')) as SVGRectElement[];
    expect(rects.map(rect => rect.getAttribute('fill'))).toEqual(['#a3553d', '#a3553d']);
  });

  it('点「其他要调整的摊位」里的编号就选中那一摊，列表换成剩下那摊', () => {
    seed([booth({ id: 1, type: 'desk', x: 20, y: 20 }), booth({ id: 2, type: 'desk', x: 21, y: 21 })]);
    view();
    fireEvent.click(within(screen.getByRole('list', { name: '其他要调整的摊位' })).getByRole('button', { name: 'B02' }));
    const others = screen.getByRole('list', { name: '其他要调整的摊位' });
    expect(within(others).getByRole('button', { name: 'B01' })).toBeTruthy();
    expect(within(others).queryByRole('button', { name: 'B02' })).toBeNull();
  });

  it('没有摊位需要调整时不出这一行', () => {
    seed([booth({ id: 1, type: 'desk', x: 20, y: 20 }), booth({ id: 2, type: 'desk', x: 30, y: 30 })]);
    view();
    expect(screen.queryByRole('list', { name: '其他要调整的摊位' })).toBeNull();
  });

  it('两对摊位各自互压：除选中那摊外，其余三摊都列出来', () => {
    seed([
      booth({ id: 1, type: 'desk', x: 20, y: 20 }),
      booth({ id: 2, type: 'desk', x: 21, y: 21 }),
      booth({ id: 3, type: 'desk', x: 40, y: 40 }),
      booth({ id: 4, type: 'desk', x: 41, y: 41 }),
    ]);
    view();
    const others = screen.getByRole('list', { name: '其他要调整的摊位' });
    expect(within(others).getAllByRole('button').map(button => button.textContent)).toEqual(['B02', 'B03', 'B04']);
  });
});

describe('手绘图层', () => {
  it('开始画闭合图层：提示已选点数，完成按钮按点数停用', () => {
    const { drawButtons, svg } = view();
    fireEvent.click(drawButtons()[0]);
    expect(screen.getByText('在图上依次选点。已选 0 点。')).toBeTruthy();
    const finish = screen.getByRole('button', { name: '完成绘制' }) as HTMLButtonElement;
    expect(finish.disabled).toBe(true);
    fireEvent.pointerDown(svg, pointer({ clientX: 10, clientY: 10 }));
    fireEvent.pointerDown(svg, pointer({ clientX: 30, clientY: 10 }));
    expect(screen.getByText('在图上依次选点。已选 2 点。')).toBeTruthy();
    expect(finish.disabled).toBe(true);
    fireEvent.pointerDown(svg, pointer({ clientX: 30, clientY: 30 }));
    expect(finish.disabled).toBe(false);
  });

  it('开放路线两点就能完成', () => {
    const { drawButtons, svg } = view();
    fireEvent.click(drawButtons()[2]);
    fireEvent.pointerDown(svg, pointer({ clientX: 10, clientY: 10 }));
    fireEvent.pointerDown(svg, pointer({ clientX: 30, clientY: 30 }));
    expect((screen.getByRole('button', { name: '完成绘制' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('图外的点不计入', () => {
    const { drawButtons, svg } = view();
    fireEvent.click(drawButtons()[2]);
    fireEvent.pointerDown(svg, pointer({ clientX: -5, clientY: 10 }));
    fireEvent.pointerDown(svg, pointer({ clientX: 10, clientY: 500 }));
    expect(screen.getByText('在图上依次选点。已选 0 点。')).toBeTruthy();
  });

  it('完成绘制：图层出现在图上，显隐按钮出现', () => {
    const { drawButtons, svg, layerButtons } = view();
    fireEvent.click(drawButtons()[0]);
    for (const [x, y] of [[10, 10], [30, 10], [30, 30]]) fireEvent.pointerDown(svg, pointer({ clientX: x, clientY: y }));
    fireEvent.click(screen.getByRole('button', { name: '完成绘制' }));
    expect(svg.querySelector('polygon[fill="#bd652c"]')).toBeTruthy();
    expect(Array.from(svg.querySelectorAll('text')).some(text => text.textContent === '活动边界 L1')).toBe(true);
    expect(layerButtons().map(button => button.textContent)).toEqual(['摊位与设施', '活动边界']);
  });

  it('隐藏图层：图上不再画，再点回来', () => {
    const { drawButtons, svg, layerButtons } = view();
    fireEvent.click(drawButtons()[0]);
    for (const [x, y] of [[10, 10], [30, 10], [30, 30]]) fireEvent.pointerDown(svg, pointer({ clientX: x, clientY: y }));
    fireEvent.click(screen.getByRole('button', { name: '完成绘制' }));
    fireEvent.click(layerButtons()[1]);
    expect(layerButtons()[1].getAttribute('aria-pressed')).toBe('false');
    expect(svg.querySelector('polygon[fill="#bd652c"]')).toBeNull();
    fireEvent.click(layerButtons()[1]);
    expect(svg.querySelector('polygon[fill="#bd652c"]')).toBeTruthy();
  });

  it('取消绘制：草稿清空', () => {
    const { drawButtons, svg } = view();
    fireEvent.click(drawButtons()[0]);
    fireEvent.pointerDown(svg, pointer({ clientX: 10, clientY: 10 }));
    fireEvent.click(screen.getByRole('button', { name: '取消绘制' }));
    expect(screen.queryByText(/在图上依次选点/)).toBeNull();
    expect(svg.querySelectorAll('circle[r=".65"]')).toHaveLength(0);
  });

  it('撤回上一条标绘；没有标绘时不出这个按钮', () => {
    const { drawButtons, svg } = view();
    expect(screen.queryByRole('button', { name: '撤回上一条标绘' })).toBeNull();
    fireEvent.click(drawButtons()[2]);
    fireEvent.pointerDown(svg, pointer({ clientX: 10, clientY: 10 }));
    fireEvent.pointerDown(svg, pointer({ clientX: 30, clientY: 30 }));
    fireEvent.click(screen.getByRole('button', { name: '完成绘制' }));
    fireEvent.click(screen.getByRole('button', { name: '撤回上一条标绘' }));
    expect(svg.querySelectorAll('polyline[stroke="#245d82"]')).toHaveLength(0);
    expect(screen.queryByRole('button', { name: '撤回上一条标绘' })).toBeNull();
  });

  it('画图层会退出摆放态；选规格会丢掉草稿', () => {
    const { drawButtons, typeButtons, svg } = view();
    fireEvent.click(typeButtons()[0]);
    fireEvent.click(drawButtons()[0]);
    expect(typeButtons()[0].getAttribute('aria-pressed')).toBe('false');
    fireEvent.pointerDown(svg, pointer({ clientX: 10, clientY: 10 }));
    fireEvent.click(typeButtons()[0]);
    expect(screen.queryByText(/在图上依次选点/)).toBeNull();
    expect(screen.getByText('点击平面放下摊位。')).toBeTruthy();
  });

  it('摊位与设施可整体隐藏', () => {
    seed([booth()]);
    const { layerButtons, boothGroups } = view();
    expect(boothGroups()).toHaveLength(1);
    fireEvent.click(layerButtons()[0]);
    expect(layerButtons()[0].getAttribute('aria-pressed')).toBe('false');
    expect(boothGroups()).toHaveLength(0);
  });
});

describe('放大与资料', () => {
  it('放大选区：视野减半且不越出图外；全图按钮恢复', () => {
    const { svg } = view();
    fireEvent.click(screen.getByRole('button', { name: '放大选区' }));
    const zoomed = (svg.getAttribute('viewBox') as string).split(' ').map(Number);
    expect(zoomed[2]).toBe(site.width / 2);
    expect(zoomed[3]).toBe(site.height / 2);
    expect(zoomed[0]).toBeGreaterThanOrEqual(0);
    expect(zoomed[1]).toBeGreaterThanOrEqual(0);
    expect(zoomed[0]).toBeLessThanOrEqual(site.width / 2);
    expect(zoomed[1]).toBeLessThanOrEqual(site.height / 2);
    // 没选中摊位时围绕题匾取点放大。
    expect(hallMarker.x).toBeGreaterThanOrEqual(zoomed[0]);
    expect(hallMarker.x).toBeLessThanOrEqual(zoomed[0] + zoomed[2]);
    const whole = screen.getByRole('button', { name: '全图' }) as HTMLButtonElement;
    expect(whole.disabled).toBe(false);
    fireEvent.click(whole);
    expect(svg.getAttribute('viewBox')).toBe(`0 0 ${site.width} ${site.height}`);
    expect((screen.getByRole('button', { name: '全图' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('没放大过时「全图」不可用', () => {
    view();
    expect((screen.getByRole('button', { name: '全图' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('三处现场资料互斥，切换后标题、说明与出处跟着换', () => {
    const { sourceButtons } = view();
    expect(sourceButtons().map(button => button.textContent)).toEqual(points.map(point => point.label));
    expect(sourceButtons()[0].getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(sourceButtons()[2]);
    expect(sourceButtons()[2].getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('heading', { name: points[2].label })).toBeTruthy();
    expect(screen.getByText(points[2].note)).toBeTruthy();
    const card = screen.getByRole('heading', { name: points[2].label }).closest('section') as HTMLElement;
    expect(within(card).getAllByRole('listitem')).toHaveLength(points[2].sources.length);
    for (const source of points[2].sources) {
      expect(within(card).getByRole('link', { name: `${source.title} ↗` }).getAttribute('href')).toBe(source.url);
    }
  });

  it('现场照片索引列全十处出处', () => {
    view();
    const list = screen.getByRole('heading', { name: '现场照片索引' }).closest('section') as HTMLElement;
    expect(within(list).getAllByRole('listitem')).toHaveLength(photoSources.length);
    for (const source of photoSources) {
      expect(within(list).getByRole('link', { name: `${source.title} ↗` }).getAttribute('href')).toBe(source.url);
    }
  });

  it('底部三条原文链接都开新窗口', () => {
    view();
    for (const name of [/《三普古井调查表》条目 141/, /核对原文图 1/, /查看原图/]) {
      const link = screen.getByRole('link', { name });
      expect(link.getAttribute('target')).toBe('_blank');
      expect(link.getAttribute('rel')).toBe('noreferrer');
    }
  });
});

describe('导出摊位表', () => {
  it('没有摊位时不可导出', () => {
    view();
    expect((screen.getByRole('button', { name: '导出摊位表' }) as HTMLButtonElement).disabled).toBe(true);
    expect(blobs).toHaveLength(0);
  });

  it('导出 CSV：带 BOM、两行表头、每行含检查列', async () => {
    seed([booth({ id: 1, type: 'double', x: 20, y: 20 }), booth({ id: 2, type: 'sign', x: 60, y: 70, rotated: true })]);
    view();
    fireEvent.click(screen.getByRole('button', { name: '导出摊位表' }));
    expect(downloads).toEqual(['玉泉鱼跃-摊位试排.csv']);
    expect(blobs).toHaveLength(1);
    expect(blobs[0].type).toBe('text/csv;charset=utf-8');
    // Blob.text() 按 UTF-8 解码会吃掉 BOM，所以直接看字节。
    const bytes = new Uint8Array(await blobs[0].arrayBuffer());
    expect([bytes[0], bytes[1], bytes[2]]).toEqual([0xef, 0xbb, 0xbf]);
    const text = await blobs[0].text();
    expect(text).toContain('场地,玉泉鱼跃,方案性质,概念试排,坐标,图纸局部米制,实地放样,待复测');
    expect(text).toContain('编号,类型,宽米,深米,图上中心X米,图上中心Y米,转角,图上检查');
    expect(text).toContain('B01,连排摊位,6,3,20,20,0,现场可用范围待核');
    expect(text).toContain('B02,导视,0.5,1,60,70,90,现场可用范围待核');
    expect(text.split('\r\n')).toHaveLength(4);
  });

  it('导出行跟着图上检查结果走', async () => {
    seed([booth({ id: 1, type: 'desk', x: 20, y: 20 }), booth({ id: 2, type: 'desk', x: 21, y: 21 })]);
    view();
    fireEvent.click(screen.getByRole('button', { name: '导出摊位表' }));
    const text = await blobs[0].text();
    expect(text).toContain('B01,服务台,2,2,20,20,0,与其他摊位重叠');
  });
});
