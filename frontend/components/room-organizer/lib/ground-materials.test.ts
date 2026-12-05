import { afterEach, describe, expect, it, vi } from 'vitest';
import { planGroundMaterialIds, type PlanZone } from '../../../../supabase/functions/_shared/site-plan';
import { groundMaterials, groundSurfaceScale, groundSurfaceOpacity, groundSurfaceUv, recommendZoneGroundSurface, resolveZoneGroundSurface, withRecommendedZoneGround } from './ground-materials';

class TestImage {
  static instances: TestImage[] = [];
  naturalWidth = 1024;
  naturalHeight = 1024;
  src = '';
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor() { TestImage.instances.push(this); }
}

afterEach(() => { vi.unstubAllGlobals(); });

async function imageFixture() {
  vi.resetModules();
  TestImage.instances = [];
  vi.stubGlobal('Image', TestImage);
  return import('./ground-materials');
}

describe('ground material library', () => {
  it.each([
    ['调音及总控制', 'carpet-charcoal'],
    ['公共餐区', 'wood-warm-oak'],
    ['公共用餐区', 'wood-warm-oak'],
    ['休闲区', 'grass-moss'],
    ['步行通道', 'paving-warm-gray'],
    ['FOH', 'carpet-charcoal'],
    ['Dining', 'wood-warm-oak'],
    ['Picnic', 'grass-moss'],
    ['Walkway', 'paving-warm-gray'],
  ])('按明确用途为%s推荐%s', (name, materialId) => {
    expect(recommendZoneGroundSurface({ name, semantic: 'reserved' })).toEqual({ materialId, rotationDeg: 0 });
  });

  it('名称优先于宽泛语义；室内休闲不用草地，每种分区都有默认材质', () => {
    expect(recommendZoneGroundSurface({ name: '公共餐区', semantic: 'audience', purpose: 'audience' })?.materialId).toBe('wood-warm-oak');
    expect(recommendZoneGroundSurface({ name: '休闲区', semantic: 'indoor', environment: 'indoor' })?.materialId).toBe('wood-warm-oak');
    expect(recommendZoneGroundSurface({ name: 'A区', semantic: 'stage' })?.materialId).toBe('carpet-charcoal');
    expect(recommendZoneGroundSurface({ name: 'A区', semantic: 'reserved', purpose: 'performance' })?.materialId).toBe('carpet-charcoal');
    for (const semantic of ['queue', 'checkin'] as const) {
      expect(recommendZoneGroundSurface({ name: 'A区', semantic })?.materialId).toBe('paving-warm-gray');
    }
    const defaults = {
      reserved: 'concrete-soft-gray', audience: 'paving-warm-gray', indoor: 'wood-warm-oak',
      medical: 'concrete-soft-gray', loading: 'concrete-soft-gray', parking: 'asphalt-charcoal',
      vip: 'carpet-sand', functional: 'concrete-soft-gray',
    } as const;
    for (const semantic of Object.keys(defaults) as (keyof typeof defaults)[]) {
      expect(recommendZoneGroundSurface({ name: 'A区', semantic }).materialId).toBe(defaults[semantic]);
    }
    expect(recommendZoneGroundSurface({ name: '自定义分区' }).materialId).toBe('concrete-soft-gray');
  });

  it('补默认不改原对象、几何或备注，不覆盖手动选材及转向', () => {
    const zone: PlanZone = { id: '11111111-1111-4111-8111-111111111111', name: '休闲区', semantic: 'reserved',
      polygon: [{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 5, y: 5 }, { x: 0, y: 5 }], notes: '保留备注' };
    const next = withRecommendedZoneGround(zone);
    expect(next).toEqual({ ...zone, groundSurface: { materialId: 'grass-moss', rotationDeg: 0 } });
    expect(next.polygon).toBe(zone.polygon);
    expect(zone.groundSurface).toBeUndefined();
    const chosen: PlanZone = { ...zone, groundSurface: { materialId: 'carpet-sand', rotationDeg: 270 } };
    expect(withRecommendedZoneGround(chosen)).toBe(chosen);
    const unknown = { ...zone, name: 'A区', notes: '休闲或用餐待定' };
    expect(withRecommendedZoneGround(unknown).groundSurface?.materialId).toBe('concrete-soft-gray');
    const unfilled = { ...zone, groundSurface: null };
    expect(withRecommendedZoneGround(unfilled)).toBe(unfilled);
  });

  it('读取默认值不改计划，显式不填充与手选值不被推荐覆盖', () => {
    const zone: PlanZone = { id: '11111111-1111-4111-8111-111111111111', name: '观众区', semantic: 'audience',
      polygon: [{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 5, y: 5 }, { x: 0, y: 5 }], notes: '' };
    const before = JSON.stringify(zone);
    expect(resolveZoneGroundSurface(zone)).toEqual({ materialId: 'paving-warm-gray', rotationDeg: 0 });
    expect(JSON.stringify(zone)).toBe(before);
    expect(resolveZoneGroundSurface({ ...zone, groundSurface: null })).toBeNull();
    const surface = { materialId: 'carpet-sand', rotationDeg: 270 } as const;
    expect(resolveZoneGroundSurface({ ...zone, groundSurface: surface })).toBe(surface);
  });

  it('matches the shared contract and retains physical texture dimensions', () => {
    expect(groundMaterials.map(material => material.id)).toEqual([...planGroundMaterialIds]);
    expect(groundMaterials.find(material => material.id === 'paving-warm-gray')?.tileSizeMeters).toEqual([1.1, 0.55]);
    for (const material of groundMaterials) {
      expect(material.maps.albedo.colorSpace).toBe('srgb');
      expect(material.maps.normal.convention).toBe('OpenGL');
      expect(material.maps.roughness.colorSpace).toBe('none');
    }
  });

  it('tiles in plan meters and rotates before applying non-square tile dimensions', () => {
    expect(groundSurfaceUv({ x: 2.2, y: 1.65 }, [1.1, 0.55], 0)[0]).toBeCloseTo(2);
    expect(groundSurfaceUv({ x: 2.2, y: 1.65 }, [1.1, 0.55], 0)[1]).toBeCloseTo(3);
    const rotated = groundSurfaceUv({ x: 2.2, y: 1.65 }, [1.1, 0.55], 90);
    expect(rotated[0]).toBeCloseTo(1.5);
    expect(rotated[1]).toBeCloseTo(-4);
  });

  it('defaults to a coarser 2x surface without mutating saved data and preserves zero opacity', () => {
    const surface = { materialId: 'grass-moss', rotationDeg: 0 } as const;
    expect(groundSurfaceScale(surface)).toBe(2);
    expect(groundSurfaceOpacity(surface)).toBe(1);
    expect(surface).toEqual({ materialId: 'grass-moss', rotationDeg: 0 });
    expect(groundSurfaceOpacity({ ...surface, opacity: 0 })).toBe(0);
    expect(groundSurfaceScale({ ...surface, scale: 0.25 })).toBe(0.25);
  });

  it.each([0.25, 2, 8])('scales both world-anchored UV axes by %s', scale => {
    for (const rotation of [0, 90, 180, 270]) {
      const original = groundSurfaceUv({ x: -12, y: 7 }, [1.1, 0.55], rotation);
      const scaled = groundSurfaceUv({ x: -12, y: 7 }, [1.1, 0.55], rotation, scale);
      expect(scaled[0]).toBeCloseTo(original[0] / scale);
      expect(scaled[1]).toBeCloseTo(original[1] / scale);
    }
  });

  it('deduplicates pending requests and notifies only active subscribers', async () => {
    const groundImages = await imageFixture();
    const listener = vi.fn();
    const stop = groundImages.subscribeGroundImages(listener);
    const file = groundMaterials[0].maps.albedo.file;
    expect(groundImages.requestGroundImage(file)).toBeNull();
    expect(groundImages.requestGroundImage(file)).toBeNull();
    expect(TestImage.instances).toHaveLength(1);
    const image = TestImage.instances[0];
    expect(image.src).toBe(`/assets/ground/v1/${file}`);
    image.onload!();
    expect(groundImages.requestGroundImage(file)).toBe(image);
    expect(listener).toHaveBeenCalledOnce();
    stop();
    groundImages.requestGroundImage(groundMaterials[0].maps.normal.file);
    TestImage.instances[1].onload!();
    expect(listener).toHaveBeenCalledOnce();
  });

  it('does not retry failed downloads on every draw and supports explicit retry', async () => {
    const groundImages = await imageFixture();
    const material = groundMaterials[0];
    groundImages.requestGroundImage(material.maps.albedo.file);
    TestImage.instances[0].onerror!();
    expect(groundImages.groundMaterialHasImageError(material.id)).toBe(true);
    expect(groundImages.requestGroundImage(material.maps.albedo.file)).toBeNull();
    expect(TestImage.instances).toHaveLength(1);
    groundImages.retryGroundMaterialImages(material.id);
    expect(TestImage.instances).toHaveLength(2);
    expect(groundImages.groundMaterialHasImageError(material.id)).toBe(false);
    TestImage.instances[1].onload!();
    expect(groundImages.requestGroundImage(material.maps.albedo.file)).toBe(TestImage.instances[1]);
  });

  it('2D capture needs only albedo without starting PBR-only downloads', async () => {
    const groundImages = await imageFixture();
    const surfaces = [{ materialId: 'paving-warm-gray' as const, rotationDeg: 0 as const }];
    expect(groundImages.groundSurfacesReady(surfaces, 'albedo')).toBe(false);
    expect(TestImage.instances).toHaveLength(1);
    TestImage.instances[0].onload!();
    expect(groundImages.groundSurfacesReady(surfaces, 'albedo')).toBe(true);
    expect(TestImage.instances).toHaveLength(1);
    expect(groundImages.groundSurfacesReady(surfaces)).toBe(false);
    expect(TestImage.instances).toHaveLength(3);
  });

  it('requires all three channels before capture and refuses a failed map', async () => {
    const groundImages = await imageFixture();
    const surfaces = [{ materialId: 'grass-moss' as const, rotationDeg: 90 as const }];
    expect(groundImages.groundSurfacesReady([...surfaces, ...surfaces])).toBe(false);
    expect(TestImage.instances).toHaveLength(3);
    TestImage.instances[0].onload!();
    TestImage.instances[1].onload!();
    expect(groundImages.groundSurfacesReady(surfaces)).toBe(false);
    TestImage.instances[2].onload!();
    expect(groundImages.groundSurfacesReady(surfaces)).toBe(true);
    const other = [{ materialId: 'carpet-sand' as const, rotationDeg: 0 as const }];
    expect(groundImages.groundSurfacesReady(other)).toBe(false);
    TestImage.instances[3].onerror!();
    expect(groundImages.groundSurfacesReady(other)).toBe(false);
    expect(groundImages.groundSurfacesReady([undefined])).toBe(true);
  });
});
