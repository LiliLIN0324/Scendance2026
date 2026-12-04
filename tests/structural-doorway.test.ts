import { describe, it, expect } from 'vitest';
import { sceneV2Schema, type SceneV2 } from '../supabase/functions/_shared/domain.ts';
import { scene, chair } from './fixtures.ts';
import {
  confirmedDoorwayObstructions,
  canApplyConfirmedDoorwayChange,
  structuralWarnings,
} from '../supabase/functions/_shared/structural-geometry.ts';

const p = (x: number, z: number) => ({ x, z });

function v2(openings: SceneV2['structure']['openings'], objects: SceneV2['objects']): SceneV2 {
  const wallId = crypto.randomUUID();
  const walls = [
    {
      id: wallId,
      start: p(0, 5),
      end: p(12, 5),
      thickness: 0.2,
      height: 3,
      kind: 'interior' as const,
      status: 'confirmed' as const,
    },
  ];
  const boundOpenings = openings.map(opening => ({ ...opening, wallId }));
  const base = scene();
  return sceneV2Schema.parse({
    ...base,
    schemaVersion: 2,
    structure: { walls, openings: boundOpenings, columns: [] },
    sources: [],
    dimensions: [],
    objects,
  });
}

const door = (status: 'confirmed' | 'detected') => ({
  id: crypto.randomUUID(),
  wallId: '',
  kind: 'door' as const,
  offset: 5,
  width: 2,
  height: 2.1,
  sillHeight: 0,
  status,
});

describe('confirmed doorway obstructions', () => {
  it('returns nothing on a legacy v1 scene', () => {
    expect(confirmedDoorwayObstructions(scene())).toEqual([]);
  });

  it('flags a furniture piece penetrating a confirmed door opening', () => {
    const opening = door('confirmed');
    const occupant = { ...chair(), position: p(6, 5) };
    const s = v2([opening], [occupant]);
    const hits = confirmedDoorwayObstructions(s);
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({ objectId: occupant.id, openingId: opening.id });
    expect(hits[0]!.penetration).toBeGreaterThan(1e-6);
  });

  it('ignores a piece kept clear of the doorway', () => {
    const opening = door('confirmed');
    const occupant = { ...chair(), position: p(6, 8) };
    const s = v2([opening], [occupant]);
    expect(confirmedDoorwayObstructions(s)).toEqual([]);
  });

  it('does not treat an unconfirmed opening as a doorway', () => {
    const opening = door('detected');
    const occupant = chair();
    const s = v2([opening], [occupant]);
    expect(confirmedDoorwayObstructions(s)).toEqual([]);
  });
});

describe('confirmed doorway change guard', () => {
  it('allows clearing a doorway penetration and rejects making it worse', () => {
    const opening = door('confirmed');
    const blocker = { ...chair(), position: p(6, 5) };
    const before = v2([opening], [blocker]);

    const cleared = structuredClone(before);
    cleared.objects[0]!.position = p(6, 8);
    expect(canApplyConfirmedDoorwayChange(before, cleared)).toBe(true);

    const worsened = v2([door('confirmed')], [{ ...chair(), position: p(6, 5) }]);
    expect(canApplyConfirmedDoorwayChange(cleared, worsened)).toBe(false);
  });
});

describe('structural warning id mapping', () => {
  it('groups a venue violation by object only and a wall collision by pair', () => {
    const outside = { ...chair(), position: p(-2, 3) };
    // Land on the wall segment outside the door span (door spans x 5–7).
    const againstWall = { ...chair(), position: p(3, 5) };
    const s = v2([door('confirmed')], [outside, againstWall]);
    const warnings = structuralWarnings(s);
    const venue = warnings.find(w => w.code === 'OUT_OF_BOUNDS');
    const wall = warnings.find(w => w.code === 'WALL_COLLISION');
    expect(venue?.ids).toEqual([outside.id]);
    expect(wall?.ids).toEqual([againstWall.id, s.structure.walls[0]!.id]);
  });
});
