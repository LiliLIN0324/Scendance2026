import { describe, expect, it } from 'vitest';
import {
  versionFromRecord,
  versionFromStore,
  versionViewFor,
  type PlanVersionView,
} from './plan-version-view';
import type { OutdoorProjectRecord } from './outdoor-project-store';
import type { SitePlanVersioned } from './site-plan-store';

const SAMPLE_PLAN_ID = '99999999-9999-4999-8999-999999999999';

function storeState(overrides: Partial<SitePlanVersioned> = {}): SitePlanVersioned {
  return {
    revision: 1,
    snapshot: {
      planId: SAMPLE_PLAN_ID,
      projectId: '88888888-8888-4888-8888-888888888888',
      revision: 1,
      updatedAt: '2026-11-10T05:00:00.000Z',
      data: {
        schemaVersion: 1,
        anchor: { lng: 120.1443, lat: 30.2459, crs: 'gcj-02', source: 'picker' },
        boundary: [
          { x: 0, y: 0 },
          { x: 200, y: 0 },
          { x: 200, y: 120 },
          { x: 0, y: 120 },
        ],
        zones: [],
        facilities: [],
        routes: [],
        nodes: [],
        workers: [],
      },
    },
    dirty: false,
    sceneRevision: undefined,
    ...overrides,
  };
}

function record(overrides: Partial<OutdoorProjectRecord> = {}): OutdoorProjectRecord {
  return {
    v: 1,
    projectId: 'house-ab12cd34',
    name: '草稿场地',
    createdAt: '2026-11-10T05:00:00.000Z',
    updatedAt: '2026-11-10T06:00:00.000Z',
    plan: null,
    ...overrides,
  };
}

describe('versionFromStore', () => {
  it('projects a confirmed snapshot planId / revision / updatedAt', () => {
    const view = versionFromStore(storeState());
    expect(view).toEqual<PlanVersionView>({
      planId: SAMPLE_PLAN_ID,
      revision: 1,
      updatedAt: '2026-11-10T05:00:00.000Z',
      dirty: false,
    });
  });

  it('keeps snapshot fields when the draft is dirty', () => {
    const view = versionFromStore(storeState({ revision: 2, dirty: true }));
    expect(view.planId).toBe(SAMPLE_PLAN_ID);
    expect(view.revision).toBe(2);
    expect(view.dirty).toBe(true);
  });

  it('keeps the dirty flag on an empty store row without identity fields', () => {
    const view = versionFromStore(storeState({ snapshot: undefined, revision: 0, dirty: true }));
    expect(view.dirty).toBe(true);
    expect(view.planId).toBeNull();
    expect(view.revision).toBeNull();
  });

  it('drops identity fields for an empty store row', () => {
    const view = versionFromStore(storeState({ revision: 0, snapshot: undefined, dirty: false }));
    expect(view).toEqual<PlanVersionView>({ planId: null, revision: null, updatedAt: null, dirty: false });
  });

  it('returns an empty view for a null store state', () => {
    expect(versionFromStore(null)).toEqual<PlanVersionView>({
      planId: null,
      revision: null,
      updatedAt: null,
      dirty: false,
    });
  });
});

describe('versionFromRecord', () => {
  it('reads remoteRevision / updatedAt / unsynced dirty, planId stays null', () => {
    const view = versionFromRecord(record({ remoteRevision: 7, unsyncedPlan: true }));
    expect(view).toEqual<PlanVersionView>({
      planId: null,
      revision: 7,
      updatedAt: '2026-11-10T06:00:00.000Z',
      dirty: true,
    });
  });

  it('falls back to null revision and dirty=false on a legacy record without remote fields', () => {
    const view = versionFromRecord(record());
    expect(view.revision).toBeNull();
    expect(view.dirty).toBe(false);
  });

  it('drops a non-finite remoteRevision as null instead of treating it as a version', () => {
    const view = versionFromRecord(record({ remoteRevision: NaN as never }));
    expect(view.revision).toBeNull();
  });

  it('does not reuse the house projectId as a snapshot planId', () => {
    const view = versionFromRecord(record({ remoteActivityId: 'house-ab12cd34' }));
    expect(view.planId).toBeNull();
  });

  it('returns an empty view for a null record', () => {
    expect(versionFromRecord(null)).toEqual<PlanVersionView>({
      planId: null,
      revision: null,
      updatedAt: null,
      dirty: false,
    });
  });

  it('treats a blank updatedAt as absent', () => {
    const view = versionFromRecord(record({ updatedAt: '' }));
    expect(view.updatedAt).toBeNull();
  });
});

describe('versionViewFor', () => {
  it('prefers the store view once a snapshot planId is issued', () => {
    const view = versionViewFor(storeState(), record({ remoteRevision: 9, unsyncedPlan: true }));
    expect(view).toEqual<PlanVersionView>({
      planId: SAMPLE_PLAN_ID,
      revision: 1,
      updatedAt: '2026-11-10T05:00:00.000Z',
      dirty: false,
    });
  });

  it('falls back to the record view for a null store state', () => {
    const view = versionViewFor(null, record({ remoteRevision: 7, unsyncedPlan: true }));
    expect(view).toEqual<PlanVersionView>({
      planId: null,
      revision: 7,
      updatedAt: '2026-11-10T06:00:00.000Z',
      dirty: true,
    });
  });

  it('falls back to the record view when the store row has no snapshot', () => {
    const view = versionViewFor(
      storeState({ snapshot: undefined, revision: 0 }),
      record({ remoteRevision: 4 }),
    );
    expect(view.planId).toBeNull();
    expect(view.revision).toBe(4);
  });

  it('does not treat an empty snapshot planId as issued', () => {
    const emptyPlanStore = storeState({
      snapshot: { ...storeState().snapshot!, planId: '' },
    });
    const view = versionViewFor(emptyPlanStore, record({ remoteRevision: 3 }));
    expect(view.planId).toBeNull();
    expect(view.revision).toBe(3);
  });

  it('returns an empty view when neither side has state', () => {
    expect(versionViewFor(null, null)).toEqual<PlanVersionView>({
      planId: null,
      revision: null,
      updatedAt: null,
      dirty: false,
    });
  });
});
