import { describe, expect, it } from 'vitest';
import { groundCoverage, preferredGround, weddingGroundEvidence } from './wedding-ground-evidence';

const box = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }];
const rect = { w: 0, e: 10, s: 0, n: 10 };
const area = (name: string, tags: Record<string, string>) => ({ id: name, name, tags, ring: box });

describe('婚礼地表依据', () => {
  it('公园、广场名和停车场不冒充草坪或宴席铺装，只读明确地表标签', () => {
    const evidence = weddingGroundEvidence([
      area('公园', { leisure: 'park' }), area('广场', { place: 'square' }),
      area('停车场', { amenity: 'parking', surface: 'concrete' }),
      area('私人园林', { surface: 'grass', access: 'private' }),
      area('草坪', { landcover: 'grass' }), area('铺装广场', { place: 'square', surface: 'paving_stones' }),
    ]);
    expect(evidence.map(({ name, kind }) => [name, kind])).toEqual([['草坪', 'lawn'], ['铺装广场', 'paved']]);
  });

  it('用多边形实际覆盖率，不拿中心点、包围盒或冲突的分类当场地凭据', () => {
    const triangle = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 10 }];
    expect(groundCoverage(rect, triangle)).toBe(0.5);
    expect(groundCoverage(rect, box.map(p => ({ ...p, x: p.x + 5 })))).toBe(0.5);
    const lawn = weddingGroundEvidence([area('草坪', { surface: 'grass' })]);
    expect(preferredGround(rect, lawn, 'lawn')?.name).toBe('草坪');
    expect(preferredGround(rect, [{ ...lawn[0]!, ring: triangle }], 'lawn')).toBeNull();
    expect(preferredGround(rect, [...lawn, ...weddingGroundEvidence([area('重叠铺装', { surface: 'concrete' })])], 'lawn')).toBeNull();
  });
});
