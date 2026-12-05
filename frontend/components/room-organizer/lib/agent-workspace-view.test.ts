import { describe, expect, it } from 'vitest';
import {
  buildAgentWorkspaceView,
  siteFactsFromProposal,
  workspaceChange,
  workspaceChecks,
  workspaceStatus,
  workspaceSteps,
  type WorkspaceRun,
} from './agent-workspace-view';

const plan = (statuses: Array<'pending' | 'doing' | 'done' | 'skipped'>) => ({
  items: statuses.map((status, index) => ({ id: `p${index}`, label: `步骤 ${index + 1}`, status })),
});

describe('agent workspace view', () => {
  it('只从真实状态推导运行态', () => {
    expect(workspaceStatus({ isRunning: true })).toBe('running');
    expect(workspaceStatus({ isRunning: false })).toBe('idle');
    expect(workspaceStatus({ isRunning: false, emptyOutcome: true })).toBe('failed');
    expect(workspaceStatus({ isRunning: false, plan: plan(['done', 'pending']) })).toBe('partial');
    expect(workspaceStatus({ isRunning: false, plan: plan(['done', 'skipped']) })).toBe('done');
  });

  it('按 started 帧生成步骤，并把 finished 回填到同一次调用', () => {
    const run: WorkspaceRun = {
      isRunning: false,
      eventLog: [
        { seq: 1, tool: 'get_scene', stage: 'started', outcome: null },
        { seq: 2, tool: 'get_scene', stage: 'finished', outcome: 'success', durationMs: 800 },
        { seq: 3, tool: 'find_free_areas', stage: 'started', outcome: null },
        { seq: 4, tool: 'find_free_areas', stage: 'finished', outcome: 'failed' },
      ],
    };
    expect(workspaceSteps(run)).toMatchObject([
      { tool: 'get_scene', status: 'success', durationMs: 800 },
      { tool: 'find_free_areas', status: 'failed', durationMs: null },
    ]);
  });

  it('结束但没收到 finished 的步骤标为 unknown，不冒充成功', () => {
    const run: WorkspaceRun = {
      isRunning: false,
      eventLog: [{ seq: 1, tool: 'get_scene', stage: 'started', outcome: null }],
    };
    expect(workspaceSteps(run)[0]).toMatchObject({ status: 'unknown' });
  });

  it('同一工具多次调用不会互相覆盖结果', () => {
    const run: WorkspaceRun = {
      isRunning: false,
      eventLog: [
        { seq: 1, tool: 'get_scene', stage: 'started', outcome: null },
        { seq: 2, tool: 'get_scene', stage: 'finished', outcome: 'success' },
        { seq: 3, tool: 'get_scene', stage: 'started', outcome: null },
        { seq: 4, tool: 'get_scene', stage: 'finished', outcome: 'failed' },
      ],
    };
    expect(workspaceSteps(run).map(step => step.status)).toEqual(['success', 'failed']);
  });

  it('没有事件时退回本机步骤，且不补不存在的耗时/数量', () => {
    const run: WorkspaceRun = {
      isRunning: false,
      stepLog: [{ toolName: 'local_preview', outcome: 'done' }],
    };
    expect(workspaceSteps(run)[0]).toMatchObject({ tool: 'local_preview', status: 'success', durationMs: null, itemCount: null });
  });

  it('有 warning 只列 attention，不编造通过项', () => {
    const checks = workspaceChecks({
      warnings: [{ code: 'OVERLAP', ids: ['a', 'b'] }],
    });
    expect(checks.attention).toHaveLength(1);
    expect(checks.attention[0]).toMatchObject({ code: null, label: '物件重叠', detail: null });
    expect(JSON.stringify(checks)).not.toContain('OVERLAP');
    expect(checks.passed).toEqual([]);
  });

  it('空 warnings 不等于全部通过', () => {
    const checks = workspaceChecks({ warnings: [] });
    expect(checks.attention).toEqual([]);
    expect(checks.passed).toEqual([]);
    expect(checks.unknown[0]?.label).toContain('不等于全部通过');
  });

  it('没有 proposal 时明确写没有回执', () => {
    const checks = workspaceChecks(null);
    expect(checks.passed).toEqual([]);
    expect(checks.unknown[0]?.label).toBe('本次没有可用的检查回执');
  });

  it('按 id 计算新增/删除/移动/替换', () => {
    const change = workspaceChange({
      base_scene: { objects: [
        { id: 'a', assetId: 'x', position: { x: 0, z: 0 } },
        { id: 'b', assetId: 'y', position: { x: 1, z: 1 } },
        { id: 'c', assetId: 'z', position: { x: 2, z: 2 } },
      ] },
      candidate: { objects: [
        { id: 'a', assetId: 'x', position: { x: 0, z: 0 } },
        { id: 'b', assetId: 'y', position: { x: 3, z: 1 } },
        { id: 'c', assetId: 'new', position: { x: 2, z: 2 } },
        { id: 'd', assetId: 'q', position: { x: 4, z: 4 } },
      ] },
    });
    expect(change).toMatchObject({ added: 1, removed: 0, moved: 1, replaced: 1 });
  });

  it('没有 base/candidate 就不算改动', () => {
    expect(workspaceChange({ warnings: [] })).toBeNull();
  });

  it('从服务端 venue 直接生成场地事实，尺寸/净高/出入口都带来源', () => {
    const site = siteFactsFromProposal({
      base_scene: { objects: [], venue: { width: 12, depth: 9.5, height: 3.2, entrances: [{ id: 'e1' }, { id: 'e2' }] } },
    });
    expect(site.confirmed).toMatchObject([
      { label: '场地尺寸', value: '12×9.5 米', source: '场景' },
      { label: '净高', value: '3.2 米', source: '场景' },
      { label: '出入口', value: '2 个', source: '场景' },
    ]);
    expect(site.inferred).toEqual([]);
    expect(site.unknown).toEqual([]);
  });

  it('没有 venue 或尺寸无效时返回空事实，不拿对象数猜尺寸', () => {
    expect(siteFactsFromProposal(null).confirmed).toEqual([]);
    expect(siteFactsFromProposal({ base_scene: { objects: [{ id: 'a' }] } }).confirmed).toEqual([]);
    expect(siteFactsFromProposal({ base_scene: { objects: [], venue: { width: 0, depth: 9 } } }).confirmed).toEqual([]);
  });

  it('净高缺失或为 0 时不补一条假高度', () => {
    const site = siteFactsFromProposal({ base_scene: { objects: [], venue: { width: 12, depth: 9, height: 0 } } });
    expect(site.confirmed.map(fact => fact.id)).toEqual(['venue-size']);
  });

  it('统一视图只清洗真实数据，空段保持为空', () => {
    const view = buildAgentWorkspaceView({
      run: { isRunning: false, plan: plan(['done']) },
      site: {
        confirmed: [{ id: 'size', label: '尺寸', value: '120×80m', source: '场景' }],
        inferred: null,
        unknown: [{ id: 'entrance', label: '出入口', value: '未提供' }],
      },
      memory: {
        project: [{ id: 'm1', text: ' 通道至少 1.2m ', source: 'user' }],
        studio: null,
        applied: true,
      },
    });
    expect(view.site.confirmed).toHaveLength(1);
    expect(view.site.inferred).toEqual([]);
    expect(view.site.unknown[0]?.value).toBe('未提供');
    expect(view.memory.project[0]?.text).toBe('通道至少 1.2m');
    expect(view.memory.applied).toBe(true);
  });
});
