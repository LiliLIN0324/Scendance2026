import { beforeEach, describe, expect, it, vi } from 'vitest';
import { eventOperationsSchema } from '../../supabase/functions/_shared/event-operations-contract';
import { productionPlanSchema } from '../../supabase/functions/_shared/production-plan-contract';
import type { SidecarRecord } from './sidecar-records';

const readSidecarRecord = vi.fn();
vi.mock('./sidecar-records', () => ({
  readSidecarRecord: (...args: unknown[]) => readSidecarRecord(...args),
}));

const { collectBackupSidecarRecords } = await import('./backup-sidecar-collect');

const scope = '10000000-0000-4000-8000-000000000001';
const opsRef = '33333333-3333-4333-8333-333333333301';
const planRef = '33333333-3333-4333-8333-333333333302';

const opsData = eventOperationsSchema.parse({ dataKind: 'rehearsal', tasks: [{ id: opsRef, title: '签到', phase: 'event' }] });
const planData = productionPlanSchema.parse({ dataKind: 'rehearsal', staffing: [{ id: planRef, roleName: '签到岗', headcount: 2 }] });

const opsRecord: SidecarRecord = { id: opsRef, projectId: scope, kind: 'operations', data: opsData, savedAt: '2026-11-29T00:00:00.000Z' };
const planRecord: SidecarRecord = { id: planRef, projectId: scope, kind: 'plan', data: planData, savedAt: '2026-11-29T00:00:00.000Z' };

describe('collectBackupSidecarRecords', () => {
  beforeEach(() => readSidecarRecord.mockClear());

  it('collects both referenced records into the packet copies', async () => {
    readSidecarRecord.mockImplementation(async (_scopeId: string, kind: SidecarRecord['kind'], _refId: string) =>
      kind === 'operations' ? opsRecord : planRecord);
    const collected = await collectBackupSidecarRecords(scope, { operationsRef: opsRef, planRef });
    expect(collected).toEqual({ operations: opsRecord, plan: planRecord });
    expect(readSidecarRecord).toHaveBeenCalledWith(scope, 'operations', opsRef);
    expect(readSidecarRecord).toHaveBeenCalledWith(scope, 'plan', planRef);
  });

  it('keeps a present slot while omitting a missing record', async () => {
    readSidecarRecord.mockImplementation(async (_scopeId: string, kind: SidecarRecord['kind']) =>
      kind === 'operations' ? opsRecord : undefined);
    const collected = await collectBackupSidecarRecords(scope, { operationsRef: opsRef, planRef });
    expect(collected).toEqual({ operations: opsRecord });
  });

  it('returns undefined when neither slot resolves to a record', async () => {
    readSidecarRecord.mockResolvedValue(undefined);
    await expect(collectBackupSidecarRecords(scope, { operationsRef: opsRef, planRef })).resolves.toBeUndefined();
  });

  it('drops a corrupt slot instead of failing the whole backup', async () => {
    readSidecarRecord.mockImplementation(async (_scopeId: string, kind: SidecarRecord['kind']) => {
      if (kind === 'operations') throw new Error('侧车记录资料无法完整读取');
      return planRecord;
    });
    const collected = await collectBackupSidecarRecords(scope, { operationsRef: opsRef, planRef });
    expect(collected).toEqual({ plan: planRecord });
  });

  it('does not read storage for blank refs', async () => {
    readSidecarRecord.mockResolvedValue(undefined);
    await expect(collectBackupSidecarRecords(scope, { operationsRef: '   ', planRef: '' })).resolves.toBeUndefined();
    expect(readSidecarRecord).not.toHaveBeenCalled();
  });
});
