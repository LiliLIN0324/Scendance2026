// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render } from '@testing-library/react';
import { OutdoorWorkflowCard } from './outdoor-workflow-card';

/**
 * T1-d（2026-11-19）：卡片上幅不再用自绘示意地图冒充真实进度，
 * 改为一句简洁状态；真实候选/轮廓才上图。
 */
function makeFlow(stage = 'place') {
  const noop = vi.fn();
  return {
    state: { stage, brief: { zones: [] as unknown[] }, boundaryName: undefined as string | undefined },
    theme: undefined,
    proposal: null,
    pendingPlan: null,
    drawingMode: false,
    boundaryReady: false,
    proposalBusy: false,
    busy: false,
    loginRequired: false,
    loginSatisfied: true,
    notice: null,
    noticeKind: null,
    noticeView: null,
    noticeFix: null,
    noticeSticky: false,
    applyNoticeFix: noop,
    dismissNotice: noop,
    cardRecords: [] as unknown[],
    designSteps: [] as string[],
    drawnZones: [] as unknown[],
    boundaryRing: null as readonly { x: number; y: number }[] | null,
    unverifiedEntrances: [] as unknown[],
    libraryChoices: [] as unknown[],
    selectedLibraryId: null,
    models: null,
    thought: null,
    thoughtRequest: null,
    thoughtDraft: '',
    thoughtMs: null,
    awaitingThought: false,
    canvasNote: null,
    mapGap: false,
    scopeConfirmed: false,
    selectedFacility: null,
    approvePlan: noop,
    cancel: noop,
    handle: noop,
    action: noop,
    confirmProposal: noop,
    confirmScopeAndRoutes: noop,
    chooseLibrary: noop,
    importLibraryGlb: noop,
    cycleObjectsLayout: noop,
    startLux3dGeneration: noop,
    zoneEdits: {},
    selectZone: vi.fn(),
    manualBoundary: noop,
  };
}

describe('OutdoorWorkflowCard 上幅（T1-d）', () => {
  it('空白会话不挂常驻任务卡和手画关卡', () => {
    const { container } = render(<OutdoorWorkflowCard flow={makeFlow() as never} />);

    expect(container.querySelector('[data-testid="outdoor-workflow-card"]')).toBeNull();
    expect(container.querySelector('.ap-task-map')).toBeNull();
    expect(container.querySelector('[aria-label="地图缩略示意"]')).toBeNull();
  });

  it('zones 阶段同样没有示意地图', () => {
    const { container } = render(<OutdoorWorkflowCard flow={makeFlow('zones') as never} />);

    expect(container.querySelector('.ap-task-map')).toBeNull();
  });

  it('分区清单每行可点：点了就选中并飞到画布上的那个分区（2026-12-01）', () => {
    const flow = makeFlow('zones');
    flow.drawnZones = [
      { id: 'z1', name: '展览区', polygon: [{ x: 0, y: 0 }, { x: 8, y: 0 }, { x: 8, y: 6 }], event: '' },
      { id: 'z2', name: '停车区', polygon: [{ x: 10, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 8 }], event: '停车', environment: 'outdoor' },
    ];
    const { getByRole } = render(<OutdoorWorkflowCard flow={flow as never} />);

    const parked = getByRole('button', { name: '在画布上定位分区：停车区' });
    fireEvent.click(parked);
    expect(flow.selectZone).toHaveBeenCalledWith('z2');

    // 用途未定标黄（is-unset），点同一条照样跳到画布去补。
    const unset = getByRole('button', { name: '在画布上定位分区：展览区' });
    expect(unset.querySelector('.ap-zones-summary-use.is-unset')?.textContent).toBe('用途未定');
    fireEvent.click(unset);
    expect(flow.selectZone).toHaveBeenLastCalledWith('z1');
  });

  it('有真实红线时画真实轮廓，点数/面积从环算；带候选名时图注以名字开头（2026-11-28 拍板）', () => {
    const flow = makeFlow();
    flow.state.boundaryName = '水上森林';
    flow.boundaryRing = [
      { x: 0, y: 0 },
      { x: 30, y: 0 },
      { x: 30, y: 20 },
      { x: 0, y: 20 },
    ];
    const { container } = render(<OutdoorWorkflowCard flow={flow as never} />);

    expect(container.querySelector('.ap-boundary-thumb polygon')).not.toBeNull();
    expect(container.textContent).toContain('“水上森林”：4 个点 · 600 ㎡');
    expect(container.textContent).not.toContain('按画布真实用地红线');
    expect(container.textContent).not.toContain('30.0 × 20.0');
  });

  it('没有候选名时图注只写点数与面积，不写旧前缀', () => {
    const flow = makeFlow();
    flow.boundaryRing = [
      { x: 0, y: 0 },
      { x: 30, y: 0 },
      { x: 30, y: 20 },
      { x: 0, y: 20 },
    ];
    const { container } = render(<OutdoorWorkflowCard flow={flow as never} />);
    expect(container.textContent).toContain('4 个点 · 600 ㎡');
    expect(container.textContent).not.toContain('按画布真实用地红线');
  });

  it('没有真实红线时不出轮廓、也不造示意图形', () => {
    const { container } = render(<OutdoorWorkflowCard flow={makeFlow() as never} />);

    expect(container.querySelector('.ap-boundary-thumb')).toBeNull();
    expect(container.querySelector('polygon')).toBeNull();
  });

  it('当前执行轨迹存在时不重复阶段图注，但真实红线轮廓仍保留', () => {
    const noCaption = render(<OutdoorWorkflowCard flow={makeFlow() as never} showCaption={false} />);
    expect(noCaption.container.querySelector('.ap-stage-caption')).toBeNull();
    noCaption.unmount();

    const flow = makeFlow();
    flow.boundaryRing = [{ x: 0, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 20 }, { x: 0, y: 20 }];
    const withRing = render(<OutdoorWorkflowCard flow={flow as never} showCaption={false} />);
    expect(withRing.container.querySelector('.ap-boundary-thumb polygon')).not.toBeNull();
    expect(withRing.container.textContent).toContain('4 个点 · 600 ㎡');
  });
});

/**
 * 2026-11-22 用户拍板（幕景Agent Test 锁定区域）：范围确认完不要自己排流线，
 * 卡上多一颗「确认范围并排流线」，点了才接。
 */
describe('范围确认卡的流线入口', () => {
  it('范围卡给「确认范围并排流线」，点它才把范围与排流线接上', () => {
    const flow = makeFlow('scope');
    const confirmScopeAndRoutes = vi.fn();
    flow.proposal = {
      kind: 'scope',
      label: '确认“水上森林”的活动范围',
      warnings: [],
      next: { boundary: [], zones: [], facilities: [], routes: [], nodes: [], workers: [], vehicles: [], annotations: [], measurements: [], walls: [], designScope: [] },
    } as never;
    flow.confirmScopeAndRoutes = confirmScopeAndRoutes as never;

    const { getByRole } = render(<OutdoorWorkflowCard flow={flow as never} />);
    getByRole('button', { name: '确认范围并排流线' }).click();

    expect(confirmScopeAndRoutes).toHaveBeenCalledOnce();
  });
});

describe('Agent 文案按位置收口', () => {
  it('缺范围只给两行空状态，手画是可展开的工具，没有示意图', () => {
    const { container } = render(<OutdoorWorkflowCard flow={makeFlow('scope') as never} />);
    expect(container.querySelector('.ap-scope-guide-art')).toBeNull();
    expect(container.querySelector('.ap-scope-guide details')?.hasAttribute('open')).toBe(false);
    expect(container.querySelector('.ap-scope-guide-text')?.textContent).toContain('尚无活动范围');
  });
  it('正常阶段没有强制推进按钮；过程记录只显示一份', () => {
    const flow = makeFlow('objects');
    flow.designSteps = ['读取当前方案', '按已知用途布置'];
    const { container } = render(<OutdoorWorkflowCard flow={flow as never} />);
    expect(container.querySelector('.ap-card-actions .btn-primary')).toBeNull();
    expect(container.querySelector('.ap-design-process')).toBeNull();
    expect(container.textContent?.match(/按已知用途布置/g)).toHaveLength(1);
  });
});
