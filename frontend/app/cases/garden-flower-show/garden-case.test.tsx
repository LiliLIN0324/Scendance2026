// @vitest-environment jsdom
/**
 * 花展案例页护栏（2026-12-05 第二十九批）。
 *
 * 为什么补：这一页是客户演示入口，五步流程里每一步的图例、按钮可用性与自动选中都有讲究。
 * 坏掉的表现全是静默的——方案 B 的绕行没画、图例还写着「待换花材」、
 * 方案 A 时「模拟人工确认」居然能点、点「定位 B02」焦点没落到图上。
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GardenCase } from './garden-case';
import { change, guidePoints, handoffs, nodes, steps } from './garden-sample';

vi.mock('@/components/business/layout-preview', () => ({
  LayoutPreview: ({ name }: { name: string }) => <div data-testid="layout-preview">{name}</div>,
}));

vi.mock('next/dynamic', async () => {
  const { lazy, Suspense } = await import('react');
  return {
    default: (load: () => Promise<(props: Record<string, unknown>) => JSX.Element>, options?: { loading?: () => JSX.Element }) => {
      const Loaded = lazy(async () => ({ default: await load() }));
      return function Dynamic(props: Record<string, unknown>) {
        return <Suspense fallback={options?.loading ? options.loading() : null}><Loaded {...props} /></Suspense>;
      };
    },
  };
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const stepButtons = () => within(screen.getByRole('navigation', { name: '筹办步骤' })).getAllByRole('button');
const mapCard = () => screen.getByRole('region', { name: '秋圃示范园' });
const nodeList = () => within(mapCard()).getByRole('group', { name: '选择展点' });
const selectedPanel = () => document.querySelector('[aria-live="polite"]') as HTMLElement;

function goStep(index: number) {
  fireEvent.click(stepButtons()[index]);
}

/** 右侧检查器：标题 id 固定为 garden-step，标题文字随步骤换。 */
function currentInspector() {
  return (document.getElementById('garden-step') as HTMLElement).closest('section') as HTMLElement;
}

describe('骨架', () => {
  it('标题、徽标与两条出口链接', () => {
    render(<GardenCase />);
    expect(screen.getByRole('heading', { level: 1, name: '园林花展布置与换花' })).toBeTruthy();
    expect(screen.getByText('幕景自制模拟 · 参考公开花展流程')).toBeTruthy();
    expect(screen.getByRole('link', { name: '幕景官网' }).getAttribute('href')).toBe('/introduction');
    expect(screen.getByRole('link', { name: /打开真实场地试排/ }).getAttribute('href')).toBe('/cases/garden-flower-show/yuquan');
  });

  it('五步导航：标题与说明逐字来自样例数据，只有当前步带 aria-current', () => {
    render(<GardenCase />);
    const buttons = stepButtons();
    expect(buttons).toHaveLength(5);
    buttons.forEach((button, index) => {
      expect(button.textContent).toContain(steps[index].title);
      expect(button.textContent).toContain(steps[index].detail);
      expect(button.getAttribute('aria-current')).toBe(index === 0 ? 'step' : null);
    });
  });

  it('步骤计数跟着走', () => {
    render(<GardenCase />);
    expect(currentInspector().textContent).toContain('01 / 05');
    goStep(2);
    expect(currentInspector().textContent).toContain('03 / 05');
  });

  it('页脚两段说明与两条公开资料外链', () => {
    render(<GardenCase />);
    expect(screen.getByRole('heading', { name: '现有工作台' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: '未来版概念演示' })).toBeTruthy();
    for (const link of screen.getAllByRole('link')) {
      if (link.getAttribute('href')?.startsWith('http')) {
        expect(link.getAttribute('target')).toBe('_blank');
        expect(link.getAttribute('rel')).toBe('noreferrer');
      }
    }
  });
});

describe('步骤切换', () => {
  it('第一步没有「上一步」，最后一步没有「下一步」', () => {
    render(<GardenCase />);
    expect(screen.queryByRole('button', { name: /上一步/ })).toBeNull();
    expect(screen.getByRole('button', { name: `下一步 · ${steps[1].title} →` })).toBeTruthy();
    goStep(4);
    expect(screen.queryByRole('button', { name: /下一步/ })).toBeNull();
    expect(screen.getByRole('button', { name: /上一步/ })).toBeTruthy();
  });

  it('下一步与上一步来回走', () => {
    render(<GardenCase />);
    fireEvent.click(screen.getByRole('button', { name: /下一步/ }));
    expect(currentInspector().textContent).toContain('02 / 05');
    fireEvent.click(screen.getByRole('button', { name: /上一步/ }));
    expect(currentInspector().textContent).toContain('01 / 05');
  });

  it('走到第三步及以后自动选中变更展点 B02', () => {
    render(<GardenCase />);
    goStep(2);
    expect(within(nodeList()).getAllByRole('button')[1].getAttribute('aria-pressed')).toBe('false');
    goStep(3);
    expect(within(nodeList()).getAllByRole('button')[1].getAttribute('aria-pressed')).toBe('true');
    expect(selectedPanel().textContent).toContain('B02 · 层叠菊台');
  });

  it('点步骤按钮可以直接跳步', () => {
    render(<GardenCase />);
    goStep(4);
    expect(currentInspector().textContent).toContain('05 / 05');
  });
});

describe('第 1 步：看场地', () => {
  it('平面图打开项目边界，图例里有「项目边界」', () => {
    render(<GardenCase />);
    expect(mapCard().querySelector('path[stroke-dasharray="7 5"]')).toBeTruthy();
    expect(mapCard().textContent).toContain('项目边界');
  });

  it('没有 A/B 对照也没有交接岗位', () => {
    render(<GardenCase />);
    expect(screen.queryByRole('group', { name: '补花方案对照' })).toBeNull();
    expect(screen.queryByRole('group', { name: '交接岗位' })).toBeNull();
    expect(mapCard().textContent).toContain('原创示意底图');
  });

  it('右侧三条场地事实', () => {
    render(<GardenCase />);
    const body = currentInspector().textContent ?? '';
    expect(body).toContain('自绘园区 · 72 × 46 米图幅');
    expect(body).toContain('图中虚线以内');
    expect(body).toContain('主办、制作、园艺、现场与导览');
  });
});

describe('第 2 步：定展点', () => {
  it('空间视图两态，默认平面', () => {
    render(<GardenCase />);
    goStep(1);
    const [flat, three] = within(screen.getByRole('group', { name: '空间视图' })).getAllByRole('button');
    expect(flat.getAttribute('aria-pressed')).toBe('true');
    expect(three.getAttribute('aria-pressed')).toBe('false');
  });

  it('设备没有 WebGL：给出提示并留在平面图', () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    render(<GardenCase />);
    goStep(1);
    fireEvent.click(screen.getByRole('button', { name: '三维预览' }));
    expect(screen.getByRole('status').textContent).toBe('这台设备暂时无法打开三维预览，可以继续用平面图查看布置。');
    expect(screen.queryByTestId('layout-preview')).toBeNull();
    expect(within(screen.getByRole('group', { name: '空间视图' })).getAllByRole('button')[0].getAttribute('aria-pressed')).toBe('true');
  });

  it('设备有 WebGL：打开三维布置预览，切回平面就收起', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({} as never);
    render(<GardenCase />);
    goStep(1);
    fireEvent.click(screen.getByRole('button', { name: '三维预览' }));
    expect((await screen.findByTestId('layout-preview')).textContent).toBe('秋圃示范园布置示意');
    expect(screen.queryByRole('status')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '平面' }));
    await waitFor(() => expect(screen.queryByTestId('layout-preview')).toBeNull());
    expect(mapCard().querySelector('svg')).toBeTruthy();
  });

  it('三维开着时点展点会退回平面（选展点是为了在图上核对）', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({} as never);
    render(<GardenCase />);
    goStep(1);
    fireEvent.click(screen.getByRole('button', { name: '三维预览' }));
    await screen.findByTestId('layout-preview');
    fireEvent.click(within(nodeList()).getAllByRole('button')[2]);
    await waitFor(() => expect(screen.queryByTestId('layout-preview')).toBeNull());
    expect(selectedPanel().textContent).toContain('C03');
  });

  it('展点事实跟着选中展点走', () => {
    render(<GardenCase />);
    goStep(1);
    expect(currentInspector().textContent).toContain(nodes[0].kind);
    fireEvent.click(within(nodeList()).getAllByRole('button')[1]);
    expect(currentInspector().textContent).toContain(nodes[1].kind);
    expect(currentInspector().textContent).toContain(`${nodes[1].width} × ${nodes[1].depth} 米`);
  });

  it('挪导视：按钮文案两态互换，图上导视牌跟着换位置', () => {
    render(<GardenCase />);
    goStep(1);
    const before = mapCard().querySelector(`g[transform="translate(${guidePoints[0][0] - 10} ${guidePoints[0][1] - 9})"]`);
    expect(before).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '把导视移到北侧支路口' }));
    expect(screen.getByRole('button', { name: '把导视移回南入口' })).toBeTruthy();
    expect(mapCard().querySelector(`g[transform="translate(${guidePoints[1][0] - 10} ${guidePoints[1][1] - 9})"]`)).toBeTruthy();
    expect(currentInspector().textContent).toContain('导视在北侧支路口');
  });

  it('图例里没有「项目边界」', () => {
    render(<GardenCase />);
    goStep(1);
    expect(mapCard().textContent).not.toContain('项目边界');
  });
});

describe('第 3 步：排进场', () => {
  it('布展时段跟着选中展点走', () => {
    render(<GardenCase />);
    goStep(2);
    const slots = within(screen.getByRole('group', { name: '布展时段' })).getAllByRole('button');
    expect(slots[0].getAttribute('aria-pressed')).toBe('true');
    expect(slots[0].textContent).toContain(nodes[0].slot);
    fireEvent.click(slots[2]);
    expect(slots[2].getAttribute('aria-pressed')).toBe('true');
    const body = currentInspector().textContent ?? '';
    expect(body).toContain(`${nodes[2].batch} · ${nodes[2].material} ${nodes[2].count} 盆`);
    expect(body).toContain(nodes[2].task);
    expect(body).toContain(`${change.reserve} · 同色系小菊 ${change.quantity} 盆`);
  });
});

describe('第 4 步：补花', () => {
  it('A/B 两态互斥，切换后自动选中 B02', () => {
    render(<GardenCase />);
    goStep(3);
    const [a, b] = within(screen.getByRole('group', { name: '补花方案对照' })).getAllByRole('button');
    expect(a.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(within(nodeList()).getAllByRole('button')[0]);
    fireEvent.click(b);
    expect(b.getAttribute('aria-pressed')).toBe('true');
    expect(within(nodeList()).getAllByRole('button')[1].getAttribute('aria-pressed')).toBe('true');
  });

  it('图例随方案换：方案 A 待换花材，方案 B 补花区 + 临时导览', () => {
    render(<GardenCase />);
    goStep(3);
    expect(mapCard().textContent).toContain('待换花材');
    expect(mapCard().textContent).not.toContain('补花区');
    fireEvent.click(within(screen.getByRole('group', { name: '补花方案对照' })).getAllByRole('button')[1]);
    expect(mapCard().textContent).toContain('补花区');
    expect(mapCard().textContent).not.toContain('待换花材');
    expect(mapCard().textContent).toContain('作业期间临时导览');
  });

  it('方案 B 才把支路画成蓝色虚线', () => {
    render(<GardenCase />);
    goStep(3);
    const detourLines = () => Array.from(mapCard().querySelectorAll('polyline')).filter(line => line.getAttribute('stroke') === '#3e6676');
    expect(detourLines()).toHaveLength(0);
    fireEvent.click(within(screen.getByRole('group', { name: '补花方案对照' })).getAllByRole('button')[1]);
    expect(detourLines()).toHaveLength(1);
  });

  it('方案 A 才在 B02 上画斜纹，方案 B 换成虚线空框', () => {
    render(<GardenCase />);
    goStep(3);
    expect(mapCard().querySelector('rect[fill="url(#garden-hatch)"]')).toBeTruthy();
    fireEvent.click(within(screen.getByRole('group', { name: '补花方案对照' })).getAllByRole('button')[1]);
    expect(mapCard().querySelector('rect[fill="url(#garden-hatch)"]')).toBeNull();
    expect(mapCard().querySelector('rect[stroke="#647747"]')).toBeTruthy();
  });

  it('模拟 AI 建议：默认收起，点开才出内容', () => {
    render(<GardenCase />);
    goStep(3);
    const toggle = screen.getByRole('button', { name: '查看模拟 AI 建议' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(toggle.getAttribute('aria-controls')).toBe('garden-suggestion');
    const panel = document.getElementById('garden-suggestion') as HTMLElement;
    expect(panel.hidden).toBe(true);
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(toggle.textContent).toBe('收起 AI 建议');
    expect(panel.hidden).toBe(false);
    expect(panel.textContent).toContain(change.suggestion);
    for (const entry of change.evidence) expect(panel.textContent).toContain(entry);
    expect(panel.textContent).toContain(change.checks);
  });

  it('定位 B02：选中变更展点并把焦点放到图上', () => {
    render(<GardenCase />);
    goStep(3);
    fireEvent.click(within(nodeList()).getAllByRole('button')[0]);
    fireEvent.click(screen.getByRole('button', { name: '定位 B02' }));
    expect(selectedPanel().textContent).toContain('B02');
    expect(document.activeElement).toBe(screen.getByLabelText('展点定位'));
  });

  it('只有方案 B 能模拟确认；确认后出状态句', () => {
    render(<GardenCase />);
    goStep(3);
    const confirm = screen.getByRole('button', { name: '模拟人工确认方案 B' });
    expect((confirm as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(screen.getByRole('group', { name: '补花方案对照' })).getAllByRole('button')[1]);
    expect((screen.getByRole('button', { name: '模拟人工确认方案 B' }) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: '模拟人工确认方案 B' }));
    expect(screen.getByRole('status').textContent).toBe('已模拟确认方案 B。交接图已标为 R02，现场复核仍列为待办。');
    expect(screen.queryByRole('button', { name: '模拟人工确认方案 B' })).toBeNull();
  });

  it('当前选中面板说明这次变更是否涉及该展点', () => {
    render(<GardenCase />);
    goStep(3);
    expect(selectedPanel().textContent).toContain('本次变更涉及此展点');
    fireEvent.click(within(nodeList()).getAllByRole('button')[0]);
    expect(selectedPanel().textContent).toContain('本次变更未涉及此展点');
  });

  it('方案 A 的说明文案：待安排替换与复核', () => {
    render(<GardenCase />);
    goStep(3);
    const body = currentInspector().textContent ?? '';
    expect(body).toContain('CH-02 共 36 盆，12 盆待换');
    expect(body).toContain('待安排替换与复核，图中保留原导览');
    fireEvent.click(within(screen.getByRole('group', { name: '补花方案对照' })).getAllByRole('button')[1]);
    const next = currentInspector().textContent ?? '';
    expect(next).toContain('保留 CH-02 的 24 盆，换入 CH-04 的 12 盆');
    expect(next).toContain('替换、隔离撤下花材并复核排水，作业期间绕行 B02');
  });
});

describe('第 5 步：交接', () => {
  it('三个岗位互斥，切换后选中 B02，标题与待办来自该岗位', () => {
    render(<GardenCase />);
    goStep(4);
    const roles = within(screen.getByRole('group', { name: '交接岗位' })).getAllByRole('button');
    expect(roles.map(role => role.textContent)).toEqual(handoffs.map(entry => entry.name));
    expect(roles[0].getAttribute('aria-pressed')).toBe('true');
    expect(currentInspector().textContent).toContain(handoffs[0].sheet);
    for (const task of handoffs[0].tasks) expect(currentInspector().textContent).toContain(task);
    fireEvent.click(within(nodeList()).getAllByRole('button')[0]);
    fireEvent.click(roles[2]);
    expect(roles[2].getAttribute('aria-pressed')).toBe('true');
    expect(within(nodeList()).getAllByRole('button')[1].getAttribute('aria-pressed')).toBe('true');
    expect(currentInspector().textContent).toContain(handoffs[2].sheet);
  });

  it('图例按岗位换：备花路线 / 临时围挡 / 临时导览', () => {
    render(<GardenCase />);
    goStep(4);
    const roles = () => within(screen.getByRole('group', { name: '交接岗位' })).getAllByRole('button');
    expect(mapCard().textContent).toContain('备花运送路线');
    expect(mapCard().textContent).not.toContain('临时围挡边界');
    fireEvent.click(roles()[1]);
    expect(mapCard().textContent).toContain('临时围挡边界');
    expect(mapCard().textContent).not.toContain('备花运送路线');
    fireEvent.click(roles()[2]);
    expect(mapCard().textContent).toContain('作业期间临时导览');
    expect(mapCard().textContent).not.toContain('临时围挡边界');
  });

  it('图上按岗位画：补货路线 / 变更框 / 南入口圈', () => {
    render(<GardenCase />);
    goStep(4);
    const roles = () => within(screen.getByRole('group', { name: '交接岗位' })).getAllByRole('button');
    expect(mapCard().querySelector('path[stroke-dasharray="5 5"]')).toBeTruthy();
    fireEvent.click(roles()[1]);
    expect(mapCard().querySelector('path[stroke-dasharray="5 5"]')).toBeNull();
    expect(mapCard().querySelector('rect[stroke="#884b32"]')).toBeTruthy();
    fireEvent.click(roles()[2]);
    expect(mapCard().querySelector('circle[stroke-dasharray="3 3"]')).toBeTruthy();
  });

  it('交接图永远画方案 B（不管第 4 步当时停在哪个方案）；临时导览只在第三岗位出现', () => {
    render(<GardenCase />);
    goStep(3);
    fireEvent.click(within(screen.getByRole('group', { name: '补花方案对照' })).getAllByRole('button')[0]);
    goStep(4);
    expect(mapCard().querySelector('rect[fill="url(#garden-hatch)"]')).toBeNull();
    expect(mapCard().querySelector('rect[stroke="#647747"]')).toBeTruthy();
    const detour = () => Array.from(mapCard().querySelectorAll('polyline')).some(line => line.getAttribute('stroke') === '#3e6676');
    expect(detour()).toBe(false);
    fireEvent.click(within(screen.getByRole('group', { name: '交接岗位' })).getAllByRole('button')[2]);
    expect(detour()).toBe(true);
  });

  it('版本标签：未确认是草稿，第 4 步确认过就是 R02 已确认', () => {
    render(<GardenCase />);
    goStep(3);
    fireEvent.click(within(screen.getByRole('group', { name: '补花方案对照' })).getAllByRole('button')[1]);
    fireEvent.click(screen.getByRole('button', { name: '模拟人工确认方案 B' }));
    goStep(4);
    expect(mapCard().textContent).toContain('R02 · 模拟已确认');
    expect(currentInspector().textContent).toContain('R02 · 模拟已确认');
  });

  it('没确认过就是待确认草稿', () => {
    render(<GardenCase />);
    goStep(4);
    expect(mapCard().textContent).toContain('R02 · 待确认草稿');
  });

  it('定位交接展点 B02：选中并把焦点放到图上', () => {
    render(<GardenCase />);
    goStep(4);
    fireEvent.click(within(nodeList()).getAllByRole('button')[2]);
    fireEvent.click(screen.getByRole('button', { name: '定位交接展点 B02' }));
    expect(selectedPanel().textContent).toContain('B02');
    expect(document.activeElement).toBe(screen.getByLabelText('展点定位'));
  });
});
