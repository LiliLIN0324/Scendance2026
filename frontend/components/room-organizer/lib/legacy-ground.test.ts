import { describe, expect, it } from 'vitest';
import { hasLegacyGround, legacyGroundOf } from './legacy-ground';

describe('hasLegacyGround 旧贴地底图字段判定', () => {
  it('null/undefined 与空对象均判定为无旧字段', () => {
    expect(hasLegacyGround(null)).toBe(false);
    expect(hasLegacyGround(undefined)).toBe(false);
    expect(hasLegacyGround({})).toBe(false);
    expect(legacyGroundOf(null)).toEqual({});
  });

  it('命中任一合法旧字段即判定需要迁移', () => {
    expect(hasLegacyGround({ floorPlanImage: 'data:...' })).toBe(true);
    expect(hasLegacyGround({ mapGroundPolygon: [{ lng: 120, lat: 30 }] })).toBe(true);
    expect(hasLegacyGround({ satelliteGroundRef: true })).toBe(true);
  });

  it('类型不符的旧字段不计入迁移判定', () => {
    const dirty = {
      floorPlanImage: 123,
      floorPlanOpacity: 'opaque',
      satelliteGroundRef: 'yes',
      mapGroundPolygon: 'not-an-array',
      mapLngLat: null,
      mapGroundFrame: 42,
    };
    expect(hasLegacyGround(dirty)).toBe(false);
    expect(legacyGroundOf(dirty)).toEqual({});
  });

  it('合法字段按类型浅取，不校验几何内容', () => {
    const layout = {
      floorPlanImage: 'data:image/png;base64,AA',
      floorPlanOpacity: 0.6,
      mapGroundFrame: { lng0: 120, lat0: 30, latMid: 30.1, scale: 1, latSign: -1 as const },
    };
    expect(legacyGroundOf(layout)).toEqual(expect.objectContaining({
      floorPlanImage: 'data:image/png;base64,AA',
      floorPlanOpacity: 0.6,
    }));
  });
});
