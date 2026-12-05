import { afterEach, describe, expect, it, vi } from 'vitest';
import { drawZoneLayer, planPixelToPoint, planPointToPixel, type PlanCanvasContext, type PlanViewport } from './outdoor-plan-canvas';
import * as ground from './ground-materials';

const viewport: PlanViewport = { lng: 120, lat: 30, zoom: 21, canvasW: 1200, canvasH: 800 };
const polygon = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 8 }, { x: 0, y: 8 }];
const zone = { name: '休息区', polygon, color: '#aabbcc', opacity: 0.15,
  groundSurface: { materialId: 'paving-warm-gray' as const, rotationDeg: 0 as const } };

afterEach(() => vi.restoreAllMocks());

function context(globalAlpha = 1) {
  const pattern = { setTransform: vi.fn() };
  const fills: unknown[] = [];
  const fillAlphas: number[] = [];
  const strokeAlphas: number[] = [];
  const textAlphas: number[] = [];
  const alphaStack: number[] = [];
  const raw = {
    fillStyle: '' as unknown, strokeStyle: '', lineWidth: 0, globalAlpha,
    beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), closePath: vi.fn(),
    save: vi.fn(() => { alphaStack.push(raw.globalAlpha); }),
    restore: vi.fn(() => { raw.globalAlpha = alphaStack.pop()!; }),
    stroke: vi.fn(() => { strokeAlphas.push(raw.globalAlpha); }), setLineDash: vi.fn(),
    strokeText: vi.fn(() => { textAlphas.push(raw.globalAlpha); }),
    fillText: vi.fn(() => { textAlphas.push(raw.globalAlpha); }),
    fill: () => { fills.push(raw.fillStyle); fillAlphas.push(raw.globalAlpha); },
    createPattern: vi.fn(() => pattern),
  };
  return { raw, pattern, fills, fillAlphas, strokeAlphas, textAlphas, c: { ctx: raw as unknown as CanvasRenderingContext2D, viewport } };
}

function loadedImage() {
  vi.spyOn(ground, 'requestGroundImage').mockReturnValue({ naturalWidth: 1024, naturalHeight: 512 } as HTMLImageElement);
}

describe('zone ground canvas', () => {
  it.each([
    { groundSurface: undefined },
    { groundSurface: zone.groundSurface },
  ])('uses default surface opacity while the automatic or selected image is pending: %j', override => {
    const requestImage = vi.spyOn(ground, 'requestGroundImage').mockReturnValue(null);
    const pending = context();
    drawZoneLayer(pending.c, [{ ...zone, ...override }]);
    expect(pending.fills[0]).toBe('rgba(170,187,204,1)');
    expect(pending.fillAlphas).toEqual([1]);
    expect(requestImage).toHaveBeenCalledOnce();
    expect(pending.raw.createPattern).not.toHaveBeenCalled();
  });

  it('explicit null keeps the original color and opacity without requesting a texture', () => {
    loadedImage();
    const result = context();
    const unfilled = Object.freeze({ ...zone, groundSurface: null });
    drawZoneLayer(result.c, [unfilled]);
    expect(result.fills[0]).toBe('rgba(170,187,204,0.15)');
    expect(ground.requestGroundImage).not.toHaveBeenCalled();
    expect(result.raw.createPattern).not.toHaveBeenCalled();
    expect(unfilled.groundSurface).toBeNull();
  });

  it.each([
    [{ name: '未命名区域' }, 'concrete-soft-gray'],
    [{ semantic: 'reserved' }, 'concrete-soft-gray'],
    [{ semantic: 'stage' }, 'carpet-charcoal'],
    [{ semantic: 'audience' }, 'paving-warm-gray'],
    [{ semantic: 'checkin' }, 'paving-warm-gray'],
    [{ semantic: 'queue' }, 'paving-warm-gray'],
    [{ semantic: 'parking' }, 'asphalt-charcoal'],
    [{ environment: 'indoor' }, 'wood-warm-oak'],
    [{ purpose: 'performance' }, 'carpet-charcoal'],
    [{ name: '草坪休息区' }, 'grass-moss'],
  ] satisfies Array<[Partial<Parameters<typeof drawZoneLayer>[1][number]>, string]>)('automatically textures old zones using %j without writing a surface', (basis, materialId) => {
    loadedImage();
    const original = Object.freeze({ name: '区域', polygon, ...basis });
    const before = JSON.stringify(original);
    const result = context();
    drawZoneLayer(result.c, [original]);
    expect(result.fills[0]).toBe(result.pattern);
    expect(ground.requestGroundImage).toHaveBeenCalledWith(ground.getGroundMaterial(materialId)!.maps.albedo.file);
    expect(JSON.stringify(original)).toBe(before);
    expect(original).not.toHaveProperty('groundSurface');
  });

  it('an explicit undefined surface also resolves automatically', () => {
    loadedImage();
    const original = Object.freeze({ ...zone, groundSurface: undefined });
    const result = context();
    drawZoneLayer(result.c, [original]);
    expect(result.fills[0]).toBe(result.pattern);
    expect(ground.requestGroundImage).toHaveBeenCalledWith(ground.getGroundMaterial('grass-moss')!.maps.albedo.file);
    expect(original.groundSurface).toBeUndefined();
  });

  describe.each([
    { scale: undefined, expectedScale: 2 },
    { scale: 0.25, expectedScale: 0.25 },
    { scale: 1, expectedScale: 1 },
    { scale: 8, expectedScale: 8 },
  ])('surface scale $scale (effective $expectedScale)', ({ scale, expectedScale }) => {
    it.each([0, 90, 180, 270] as const)('keeps the world grid at %s degrees through pan, zoom and bearing changes', rotationDeg => {
      loadedImage();
      const result = context();
      const selected = Object.freeze({ ...zone, groundSurface: Object.freeze({
        ...zone.groundSurface, rotationDeg, ...(scale === undefined ? {} : { scale }),
      }) });
      const before = JSON.stringify(selected);
      const cameras: PlanViewport[] = [
        viewport,
        { ...viewport, bearing: 0.7, lng: 120.0002, lat: 30.0001, zoom: 19 },
        { ...viewport, bearing: -1.2, lng: 119.9998, lat: 29.9999, zoom: 22 },
      ];
      for (const camera of cameras) {
        const c: PlanCanvasContext = { ...result.c, viewport: { ...camera, anchorLng: 120, anchorLat: 30 } };
        drawZoneLayer(c, [selected]);
        const calls = result.pattern.setTransform.mock.calls;
        const matrix = calls[calls.length - 1]![0] as DOMMatrix2DInit;
        const origin = planPointToPixel({ x: 0, y: 0 }, c.viewport);
        expect({ x: matrix.e, y: matrix.f }).toEqual(origin);
        const pixel = { x: matrix.e! + matrix.a! * 512 + matrix.c! * 128, y: matrix.f! + matrix.b! * 512 + matrix.d! * 128 };
        const point = planPixelToPoint(pixel, c.viewport);
        const angle = rotationDeg * Math.PI / 180;
        expect(point.x).toBeCloseTo(expectedScale * (Math.cos(angle) * 0.55 + Math.sin(angle) * 0.1375), 6);
        expect(point.y).toBeCloseTo(expectedScale * (Math.sin(angle) * 0.55 - Math.cos(angle) * 0.1375), 6);
        const uv = ground.groundSurfaceUv(point, [1.1, 0.55], rotationDeg, expectedScale);
        expect(uv[0]).toBeCloseTo(0.5, 6);
        expect(uv[1]).toBeCloseTo(-0.25, 6);
      }
      expect(result.fills).toEqual(cameras.map(() => result.pattern));
      expect(result.fillAlphas).toEqual(cameras.map(() => 1));
      expect(result.raw.createPattern).toHaveBeenCalledOnce();
      expect(JSON.stringify(selected)).toBe(before);
    });
  });

  it('does not stretch or restart the texture when polygon geometry changes', () => {
    loadedImage();
    const result = context();
    drawZoneLayer(result.c, [zone]);
    const first = result.pattern.setTransform.mock.calls[0][0];
    drawZoneLayer(result.c, [{ ...zone, polygon: polygon.map(p => ({ x: p.x * 2 + 1, y: p.y * 3 })) }]);
    expect(result.pattern.setTransform.mock.calls[1][0]).toEqual(first);
    expect(result.raw.createPattern).toHaveBeenCalledOnce();
  });

  it('reuses the cached pattern while changing only tile size, not the world anchor', () => {
    loadedImage();
    const result = context();
    for (const scale of [1, 0.25, 8, 1]) {
      drawZoneLayer(result.c, [{ ...zone, groundSurface: { ...zone.groundSurface, scale } }]);
    }
    const matrices = result.pattern.setTransform.mock.calls.map(([matrix]) => matrix as DOMMatrix2DInit);
    const unit = matrices[0]!;
    matrices.forEach((matrix, index) => {
      const scale = [1, 0.25, 8, 1][index]!;
      for (const axis of ['a', 'b', 'c', 'd'] as const) expect(matrix[axis]).toBeCloseTo(unit[axis]! * scale, 10);
      expect([matrix.e, matrix.f]).toEqual([unit.e, unit.f]);
    });
    expect(result.raw.createPattern).toHaveBeenCalledOnce();
  });

  describe.each([false, true])('warning outline: %s', warning => {
    it.each([0, 0.4, 1])('surface opacity %s affects pending and loaded fills, never outlines or labels', opacity => {
      const requestImage = vi.spyOn(ground, 'requestGroundImage').mockReturnValue(null);
      for (const inheritedAlpha of [1, 0.6]) {
        requestImage.mockReturnValue(null);
        const result = context(inheritedAlpha);
        const selected = Object.freeze({ ...zone, warning, groundSurface: Object.freeze({ ...zone.groundSurface, opacity }) });
        const before = JSON.stringify(selected);
        drawZoneLayer(result.c, [selected]);
        expect(result.fills[0]).toBe('rgba(170,187,204,1)');
        requestImage.mockReturnValue({ naturalWidth: 1024, naturalHeight: 512 } as HTMLImageElement);
        drawZoneLayer(result.c, [selected]);
        expect(result.fills[1]).toBe(result.pattern);
        expect(result.fillAlphas).toEqual([inheritedAlpha * opacity, inheritedAlpha * opacity]);
        expect(result.strokeAlphas).toEqual([inheritedAlpha, inheritedAlpha]);
        expect(result.textAlphas).toEqual(Array(4).fill(inheritedAlpha));
        expect(result.raw.globalAlpha).toBe(inheritedAlpha);
        expect(JSON.stringify(selected)).toBe(before);
        // A following pure-color zone must not inherit the previous surface opacity.
        drawZoneLayer(result.c, [{ ...zone, groundSurface: null }]);
        expect(result.fills[2]).toBe('rgba(170,187,204,0.15)');
        expect(result.fillAlphas[2]).toBe(inheritedAlpha);
      }
    });
  });

  it('retains warning outlines on textured zones', () => {
    loadedImage();
    const result = context();
    drawZoneLayer(result.c, [{ ...zone, warning: true }]);
    expect(result.fills[0]).toBe(result.pattern);
    expect(result.raw.setLineDash).toHaveBeenCalledWith([6, 4]);
  });
});
