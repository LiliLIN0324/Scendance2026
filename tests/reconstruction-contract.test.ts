import { describe, expect, it } from 'vitest';
import { sceneV2Schema, type SceneV2 } from '../supabase/functions/_shared/domain.ts';
import { sameReviewedGeometry } from '../supabase/functions/_shared/reconstruction-contract.ts';
import { scene, chair } from './fixtures.ts';

function base(): SceneV2 {
  const wall = {
    id: crypto.randomUUID(),
    start: { x: 0, z: 0 },
    end: { x: 12, z: 0 },
    thickness: 0.2,
    height: 3,
    kind: 'exterior' as const,
    status: 'confirmed' as const,
  };
  return sceneV2Schema.parse({
    ...scene(),
    schemaVersion: 2,
    structure: { walls: [wall], openings: [], columns: [] },
    sources: [],
    dimensions: [],
  });
}

describe('sameReviewedGeometry：复核只认几何，忽略 status 标记差异', () => {
  it('同一份结构的深克隆判定一致', () => {
    const a = base();
    expect(sameReviewedGeometry(a, structuredClone(a))).toBe(true);
  });

  it('仅墙体状态标记不同（confirmed/inferred），几何仍视为一致', () => {
    const a = base();
    const b = structuredClone(a);
    b.structure.walls[0]!.status = 'inferred';
    expect(sameReviewedGeometry(a, b)).toBe(true);
  });

  it('场地尺寸、墙体走向、物件或来源任一几何变更即判定不一致', () => {
    const a = base();

    const venueChanged = structuredClone(a);
    venueChanged.venue.width = 13;
    expect(sameReviewedGeometry(a, venueChanged)).toBe(false);

    const wallMoved = structuredClone(a);
    wallMoved.structure.walls[0]!.end = { x: 12, z: 4 };
    expect(sameReviewedGeometry(a, wallMoved)).toBe(false);

    const objectChanged = structuredClone(a);
    objectChanged.objects = [chair()];
    expect(sameReviewedGeometry(a, objectChanged)).toBe(false);
  });
});
