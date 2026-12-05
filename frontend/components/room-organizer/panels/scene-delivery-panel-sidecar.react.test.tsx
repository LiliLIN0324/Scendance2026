// @vitest-environment jsdom
/**
 * 第四十二批：读侧解析没回来时，交付面板不能把已经存下的活动安排/制作计划抹成空表，
 * 也不能在那一刻导出（导出会缺内容）。这里用 mock 把三种状态钉在确定值上，逐条验面板行为。
 */
import { webcrypto } from 'node:crypto';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryStorage } from '@/lib/test-support-memory-storage';
import { BackendSession, getBackendConfig } from '@/lib/backend-session';
import { eventOperationsSchema } from '../../../../supabase/functions/_shared/event-operations-contract';
import { makeFloor, makeItem, makeLayout } from '../lib/__testfixtures__/fixtures';
import { downloadSceneDelivery, sceneDeliveryJson } from '../lib/scene-delivery';
import { RoomEditorProvider, type RoomEditorContextValue } from '../contexts/room-editor-context';
import { SceneDeliveryPanel } from './scene-delivery-panel';

const slot = vi.hoisted(() => ({
  operations: { status: 'pending', data: undefined } as { status: string; data: unknown },
  plan: { status: 'pending', data: undefined } as { status: string; data: unknown },
}));
vi.mock('../hooks/use-sidecar-resolution', () => ({
  useSidecarResolution: (input: { kind: 'operations' | 'plan' }) =>
    input.kind === 'operations' ? slot.operations : slot.plan,
}));
vi.mock('../lib/scene-delivery', async importOriginal => ({
  ...await importOriginal<typeof import('../lib/scene-delivery')>(),
  downloadSceneDelivery: vi.fn(), exportDeliveryGlb: vi.fn(), sceneDeliveryCsv: vi.fn(),
  sceneDeliveryJson: vi.fn(), sceneExecutionCsv: vi.fn(), eventOperationsCsv: vi.fn(),
}));

const projectId = '20000000-0000-4000-8000-000000000031';
const itemId = '30000000-0000-4000-8000-000000000031';
const legacyTaskTitle = '旧整包里留下的任务';
const recordTaskTitle = '独立记录里的任务';
function workLayout() {
  return {
    ...makeLayout({ roof: { style: 'none' }, floors: [makeFloor({ items: [makeItem({ id: itemId, name: '签到椅', materialId: 'chair' })] })] }),
    id: projectId,
    eventOperations: eventOperationsSchema.parse({ dataKind: 'rehearsal', tasks: [{ id: itemId, title: legacyTaskTitle, phase: 'event' }] }),
  };
}
function editorValue(): RoomEditorContextValue {
  return { projectId, layout: workLayout(), outdoorPlan: { operationsRef: 'ops-ref-31', planRef: 'plan-ref-31' } } as unknown as RoomEditorContextValue;
}
function renderPanel() {
  return render(<RoomEditorProvider value={editorValue()}><SceneDeliveryPanel layout={workLayout()} controller={controller} onUpdateEventOperations={vi.fn()}/></RoomEditorProvider>);
}
function openExportTab(): void {
  const details = screen.getByText('内部资料').closest('details') as HTMLDetailsElement | null;
  if (details && !details.open) fireEvent.click(details.querySelector('summary')!);
  fireEvent.click(screen.getByRole('tab', { name: '导出' }));
}
function openReviewTab(): HTMLElement {
  const details = screen.getByText('内部资料').closest('details') as HTMLDetailsElement | null;
  if (details && !details.open) fireEvent.click(details.querySelector('summary')!);
  fireEvent.click(screen.getByRole('tab', { name: /^核对/ }));
  return document.getElementById('delivery-review') as HTMLElement;
}

let controller: BackendSession;
let mem: MemoryStorage;
beforeEach(() => {
  slot.operations = { status: 'pending', data: undefined };
  slot.plan = { status: 'pending', data: undefined };
  mem = new MemoryStorage();
  vi.stubGlobal('Storage', MemoryStorage);
  vi.stubGlobal('localStorage', mem);
  window.localStorage = mem;
  vi.stubGlobal('crypto', webcrypto);
  window.history.replaceState({}, '', '/');
  controller = new BackendSession(getBackendConfig({ url: '', anonKey: '' }));
  vi.mocked(sceneDeliveryJson).mockResolvedValue('{}');
});
afterEach(() => { cleanup(); controller.dispose(); mem?.clear(); vi.clearAllMocks(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('侧车解析未回时的交付面板', () => {
  it('pending 时核对页仍显示旧整包里的任务，不闪成空表', () => {
    renderPanel();
    const review = openReviewTab();
    expect(within(review).getByText(`活动任务 · 1`)).toBeTruthy();
    expect(within(review).getByText(legacyTaskTitle)).toBeTruthy();
  });

  it('pending 时导出被拦下并说明会漏内容，不落盘', async () => {
    renderPanel();
    openExportTab();
    fireEvent.click(screen.getByRole('button', { name: '导出场景 JSON' }));
    expect(await screen.findByText('活动安排与制作计划还在读取，读完再导出；现在导出会漏内容。')).toBeTruthy();
    expect(downloadSceneDelivery).not.toHaveBeenCalled();
    expect(sceneDeliveryJson).not.toHaveBeenCalled();
  });

  it('记录解析回来后按独立记录出表与导出，不拿旧整包顶替', async () => {
    slot.operations = { status: 'record', data: eventOperationsSchema.parse({ dataKind: 'rehearsal', tasks: [{ id: itemId, title: recordTaskTitle, phase: 'event' }] }) };
    slot.plan = { status: 'fallback-legacy', data: undefined };
    renderPanel();
    const review = openReviewTab();
    expect(within(review).getByText(recordTaskTitle)).toBeTruthy();
    expect(within(review).queryByText(legacyTaskTitle)).toBeNull();
    expect(screen.queryByText('活动安排与制作计划还在读取，读完再导出；现在导出会漏内容。')).toBeNull();
    openExportTab();
    fireEvent.click(screen.getByRole('button', { name: '导出场景 JSON' }));
    await waitFor(() => expect(downloadSceneDelivery).toHaveBeenCalledOnce());
    // 交出去的内容也要是独立记录那份，不是原始 props layout（原始里只有旧整包任务）。
    const exported = vi.mocked(sceneDeliveryJson).mock.calls[0]?.[0] as unknown as { eventOperations?: { tasks?: { title?: string }[] } };
    expect(exported.eventOperations?.tasks?.map(task => task.title)).toEqual([recordTaskTitle]);
  });

  it('missing 时按待核处理：出现待核提示，且不把旧整包任务当成现役安排', () => {
    slot.operations = { status: 'missing', data: undefined };
    slot.plan = { status: 'missing', data: undefined };
    renderPanel();
    const review = openReviewTab();
    expect(within(review).getByText('原方案未找到 / 已变动，待核。')).toBeTruthy();
    expect(within(review).queryByText(legacyTaskTitle)).toBeNull();
  });
});
