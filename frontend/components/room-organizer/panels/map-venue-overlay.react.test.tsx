// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeFloor, makeLayout } from '../lib/__testfixtures__/fixtures';
import { METERS_PER_DEGREE_LAT, metersPerDegreeLng, type AmapPoint } from '../lib/amap-venue';
import { ActivityBrief, LayoutAgentProvider, MapRailButton, MapVenueOverlay } from './agent-panel';
import { XIHU_LOCAL_NAME } from '../lib/research-area';
import { legacyGroundOf } from '../lib/legacy-ground';
import type { RoomLayout } from '../lib/types';
import type { WorkbenchMode } from '../lib/workbench-mode';

/** 圈画后 ground 的去向：本套件只验「交给 plan 落盘口」，存储本身由 venue-ground-slot 套件覆盖。 */
const groundWrites = vi.hoisted(() => ({ calls: [] as Array<{ id: string | undefined; polygon?: Array<{ lng: number; lat: number }> }> }));
vi.mock('../lib/venue-ground-slot', () => ({
  writeGroundToPlan: (id: string | undefined, ground: { polygon?: Array<{ lng: number; lat: number }> }) => {
    groundWrites.calls.push({ id, ...(ground.polygon ? { polygon: ground.polygon } : {}) });
    return { ok: false as const, reason: 'no-project' };
  },
}));

/** 12 × 8 米的一块地，换成高德经纬度。 */
function rect(w: number, d: number): AmapPoint[] {
  const kx = metersPerDegreeLng(30.4);
  return [
    { lng: 120.53, lat: 30.4 },
    { lng: 120.53 + w / kx, lat: 30.4 },
    { lng: 120.53 + w / kx, lat: 30.4 + d / METERS_PER_DEGREE_LAT },
    { lng: 120.53, lat: 30.4 + d / METERS_PER_DEGREE_LAT },
  ];
}

const state = vi.hoisted(() => ({ layout: null as unknown as RoomLayout, apply: vi.fn() }));

vi.mock('../contexts', () => ({
  useRoomEditor: () => ({
    layout: state.layout,
    activeFloor: state.layout.floors[0],
    activeFloorIndex: 0,
    actions: { applyLayout: state.apply, setFloorPlan: vi.fn() },
    view: { view2D: false },
    setView: vi.fn(),
    collidingIds: new Set<string>(),
  }),
}));
vi.mock('./creative-studio', () => ({
  // 这个壳不挂 CreativeStudioProvider：页面级备份动作没有提供方（换场新建入口据此保持不可用）。
  useLocalProjectBackup: () => null,
  useStudioAgent: () => ({
    exportActivity: vi.fn(async () => {}), generate: vi.fn(async () => {}), discardPreview: vi.fn(), discardPreviewForHistoryReview: vi.fn(() => true),
    setBrief: vi.fn(), brief: { event: null, guests: null }, hasSavedBrief: false, preview: null,
    stale: false, expired: false, busy: false, recoverable: false, connection: '离线引导',
  }),
}));
// 真实的高德地图在 jsdom 里画不出来，这里只留「圈完一块地」这个动作。
vi.mock('./amap-venue-picker', () => ({
  AmapVenuePicker: ({ onPick }: { onPick(pick: { name: string; location: string; polygon: AmapPoint[] }): void }) =>
    <>
      <button type="button" onClick={() => onPick({ name: '盐官潮乐之城', location: '海宁盐官', polygon: rect(12, 8) })}>模拟圈画</button>
      <button type="button" onClick={() => onPick({
        name: '平湖秋月碑亭', location: '杭州西湖',
        polygon: rect(12, 8).map(point => ({ lng: point.lng - 0.385, lat: point.lat - 0.148 })),
      })}>圈选西湖场地</button>
    </>,
}));

const callbacks = {
  workbenchMode: 'layout' as WorkbenchMode,
  onOpenMaterials: vi.fn(), onSelectMode: vi.fn(), onOpenReview: vi.fn(),
  onOpenDelivery: vi.fn(), onFit: vi.fn(),
};

function harness(opts?: {
  onReconUpload?: (preset: { name: string; hint: string }) => void;
  onVenueSaved?: () => void;
}) {
  state.layout = makeLayout({ id: 'house-overlay-test', floors: [makeFloor({ items: [] })] });
  return render(<LayoutAgentProvider onApplyResearchArea={vi.fn()} callbacks={callbacks} onPreview={vi.fn()} onApply={next => { state.layout = next; }}>
    <ActivityBrief tools={[]}/>
    <MapVenueOverlay
      {...(opts?.onReconUpload === undefined ? {} : { onReconUpload: opts.onReconUpload })}
      {...(opts?.onVenueSaved === undefined ? {} : { onVenueSaved: opts.onVenueSaved })}
    />
  </LayoutAgentProvider>);
}

afterEach(() => { cleanup(); });

describe('圈画 → 采集单 → 上传重建', () => {
  it('在西湖选址后，片区模型留在 layout，圈画边界落到 plan.ground', () => {
    harness();
    fireEvent.click(screen.getByRole('button', { name: /地图圈画/ }));
    fireEvent.click(screen.getByRole('button', { name: '圈选西湖场地' }));
    expect(state.layout.researchArea?.name).toBe(XIHU_LOCAL_NAME);
    expect(groundWrites.calls.at(-1)?.polygon).toHaveLength(4);
    expect(legacyGroundOf(state.layout).mapGroundPolygon).toBeUndefined();
    expect(state.layout.sceneAnchor?.source).toBe('picker');
  });

  it('圈完一块地浮层即收；重开地图采集单还在，不用重新圈', () => {
    harness();
    fireEvent.click(screen.getByRole('button', { name: /地图圈画/ }));
    const overlay = screen.getByRole('dialog', { name: '地图选址' });
    fireEvent.click(within(overlay).getByRole('button', { name: '模拟圈画' }));
    expect(screen.queryByRole('dialog', { name: '地图选址' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /地图圈画/ }));
    const card = screen.getByRole('region', { name: '现场采集单' });
    expect(within(card).getByText(/现场采集单 · \d+ 张 · 沿流线/)).toBeTruthy();
  });

  it('「去上传现场素材」把这块地的名字和应拍数量交给重建，并收掉浮层', () => {
    const onReconUpload = vi.fn();
    harness({ onReconUpload });
    fireEvent.click(screen.getByRole('button', { name: /地图圈画/ }));
    fireEvent.click(within(screen.getByRole('dialog', { name: '地图选址' })).getByRole('button', { name: '模拟圈画' }));
    expect(screen.queryByRole('region', { name: '现场采集单' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /地图圈画/ }));
    const card = screen.getByRole('region', { name: '现场采集单' });
    fireEvent.click(within(card).getByRole('button', { name: /去上传现场素材/ }));
    expect(onReconUpload).toHaveBeenCalledWith(expect.objectContaining({ name: '盐官潮乐之城' }));
    expect(onReconUpload.mock.calls[0]![0].hint).toMatch(/沿流线 \d+ 个站位 · 共 \d+ 张/);
    expect(screen.queryByRole('dialog', { name: '地图选址' })).toBeNull();
  });

  it('重建入口不在时，浮层里只有采集单这一个出口', () => {
    harness();
    fireEvent.click(screen.getByRole('button', { name: /地图圈画/ }));
    fireEvent.click(within(screen.getByRole('dialog', { name: '地图选址' })).getByRole('button', { name: '模拟圈画' }));
    expect(screen.queryByRole('button', { name: /去上传现场素材/ })).toBeNull();
  });

  it('立壳成功后通知工作台并收起浮层；再开地图采集单还在', () => {
    const onSaved = vi.fn();
    harness({ onVenueSaved: onSaved });
    fireEvent.click(screen.getByRole('button', { name: /地图圈画/ }));
    fireEvent.click(within(screen.getByRole('dialog', { name: '地图选址' })).getByRole('button', { name: '模拟圈画' }));
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog', { name: '地图选址' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /地图圈画/ }));
    expect(screen.getByRole('region', { name: '现场采集单' })).toBeTruthy();
  });

  it('左轨那颗地图是同一个开关：点开浮层，再点收回去', () => {
    state.layout = makeLayout({ floors: [makeFloor({ items: [] })] });
    render(<LayoutAgentProvider onApplyResearchArea={vi.fn()}callbacks={callbacks} onPreview={vi.fn()} onApply={vi.fn()}>
      <MapRailButton/>
      <MapVenueOverlay/>
    </LayoutAgentProvider>);
    const rail = screen.getByRole('button', { name: '地图选址' });
    expect(rail.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(rail);
    expect(screen.getByRole('dialog', { name: '地图选址' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '地图选址' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: '地图选址' }));
    expect(screen.queryByRole('dialog', { name: '地图选址' })).toBeNull();
  });
});
