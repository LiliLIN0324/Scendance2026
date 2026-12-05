import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import manifest from '../../../public/assets/ground/v1/manifest.json';
import type { PlanGroundSurface, PlanZone, SitePlanData } from '../../../../supabase/functions/_shared/site-plan';
import type { PlanCanvasContext } from '../lib/outdoor-plan-canvas';

// Real image cache, manifest, UV math and THREE; only browser image transport is fake.
class GroundImage {
  static instances: GroundImage[] = [];
  src = '';
  naturalWidth = 0;
  naturalHeight = 0;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor() { GroundImage.instances.push(this); }
  succeed(): void {
    this.naturalWidth = 1024;
    this.naturalHeight = 512;
    this.onload?.();
  }
  fail(): void { this.onerror?.(); }
}

let images: typeof import('../lib/ground-materials');
let buildPlanFootprint: typeof import('./plan-footprint-builder').buildPlanFootprint;
let drawZoneLayer: typeof import('../lib/outdoor-plan-canvas').drawZoneLayer;
let planPointToPixel: typeof import('../lib/outdoor-plan-canvas').planPointToPixel;
let imageCallbacks: Array<() => void>;
let unsubscribes: Array<ReturnType<typeof vi.fn>>;
let scenes: THREE.Scene[];

beforeEach(async () => {
  vi.resetModules();
  GroundImage.instances = [];
  imageCallbacks = [];
  unsubscribes = [];
  scenes = [];
  vi.stubGlobal('Image', GroundImage);
  images = await import('../lib/ground-materials');
  const subscribe = images.subscribeGroundImages;
  vi.spyOn(images, 'subscribeGroundImages').mockImplementation(listener => {
    imageCallbacks.push(listener);
    const unsubscribe = vi.fn(subscribe(listener));
    unsubscribes.push(unsubscribe);
    return unsubscribe;
  });
  ({ buildPlanFootprint } = await import('./plan-footprint-builder'));
  ({ drawZoneLayer, planPointToPixel } = await import('../lib/outdoor-plan-canvas'));
});

afterEach(() => {
  for (const scene of scenes) scene.traverse(object => {
    const mesh = object as THREE.Mesh;
    mesh.geometry?.dispose();
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    materials.forEach(material => material?.dispose());
  });
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const polygon = [
  { x: 12, y: -6 }, { x: 18, y: -6 }, { x: 18, y: 8 },
  { x: 15, y: 8 }, { x: 15, y: 2 }, { x: 12, y: 2 },
];
const metrics = { width: 40, depth: 15 }; // ENU boundary is 20 x 30: deliberately unequal scales 2 and 0.5.
const surface: PlanGroundSurface = { materialId: 'paving-warm-gray', rotationDeg: 0 };

function makePlan(groundSurface?: PlanGroundSurface | null): SitePlanData {
  return {
    schemaVersion: 1,
    anchor: { lng: 120.15, lat: 30.28, crs: 'gcj-02', source: 'manual' },
    boundary: [{ x: 10, y: -10 }, { x: 30, y: -10 }, { x: 30, y: 20 }, { x: 10, y: 20 }],
    zones: [{ id: 'zone-ground', name: '铺地区', semantic: 'reserved', color: '#617f46', opacity: 0.3, polygon, notes: '', ...(groundSurface !== undefined ? { groundSurface } : {}) }],
    facilities: [], routes: [], nodes: [], workers: [], measurements: [], annotations: [],
  } as SitePlanData;
}

function build(plan: SitePlanData, clampPoints = false): THREE.Group {
  const scene = new THREE.Scene();
  scenes.push(scene);
  expect(buildPlanFootprint(THREE, scene, plan, metrics, { clampPoints })).toBe(true);
  return scene.getObjectByName('plan-footprint') as THREE.Group;
}

function floor(group: THREE.Group, id = 'zone-ground'): THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial> {
  return group.children.find(object => object.userData.planZoneId === id) as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
}

function imageFor(file: string): GroundImage {
  const matches = GroundImage.instances.filter(image => image.src === images.groundAssetUrl(file));
  expect(matches.length).toBeGreaterThan(0);
  return matches[matches.length - 1]!;
}

function loadMaterial(id = surface.materialId): void {
  for (const map of Object.values(images.getGroundMaterial(id)!.maps)) imageFor(map.file).succeed();
}

function textureMaps(material: THREE.MeshStandardMaterial): THREE.Texture[] {
  return [material.map!, material.normalMap!, material.roughnessMap!];
}

function geometrySnapshot(mesh: THREE.Mesh): unknown {
  return {
    positions: Array.from(mesh.geometry.getAttribute('position').array),
    normals: Array.from(mesh.geometry.getAttribute('normal').array),
    indices: mesh.geometry.index ? Array.from(mesh.geometry.index.array) : null,
    position: mesh.position.toArray(),
    rotation: mesh.rotation.toArray(),
  };
}

function border(group: THREE.Group): unknown[] {
  return group.children.filter(child => child.type === 'Line2').map(child => {
    const line = child as THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
    const points = ['instanceStart', 'instanceEnd'].map(name => {
      const attribute = line.geometry.getAttribute(name);
      return Array.from({ length: attribute.count }, (_, i) => [attribute.getX(i), attribute.getY(i), attribute.getZ(i)]);
    });
    return { points, color: line.material.color.getHex(), opacity: line.material.opacity };
  });
}

describe('3D zone ground materials', () => {
  it.each(manifest.materials)('$id uses its three real maps, metric scale and PBR settings', ground => {
    const selected = { materialId: ground.id, rotationDeg: 0 } as PlanGroundSurface;
    const mesh = floor(build(makePlan(selected)));
    const material = mesh.material;
    expect(material).toBeInstanceOf(THREE.MeshStandardMaterial);
    expect(material.color.getHexString()).toBe(ground.swatch.slice(1));
    expect(material.map).toBeNull();
    expect(GroundImage.instances.map(image => image.src).sort()).toEqual(
      Object.values(ground.maps).map(map => images.groundAssetUrl(map.file)).sort(),
    );
    loadMaterial(selected.materialId);
    expect(mesh.material).toBe(material);
    expect(material.color.getHex()).toBe(0xffffff);
    expect(material).toMatchObject({ roughness: 1, metalness: 0, opacity: 1, transparent: false, depthWrite: true, side: THREE.DoubleSide, normalMapType: THREE.TangentSpaceNormalMap });
    expect(material.normalScale.toArray()).toEqual(ground.pbr.normalScale);
    expect(mesh.receiveShadow).toBe(true);
    expect(mesh.position.y).toBe(0.062);
    expect(mesh.rotation.x).toBe(-Math.PI / 2);
    const maps = textureMaps(material);
    expect(maps.map(map => map.image)).toEqual(Object.values(ground.maps).map(map => imageFor(map.file)));
    expect(maps.map(map => map.colorSpace)).toEqual([THREE.SRGBColorSpace, THREE.NoColorSpace, THREE.NoColorSpace]);
    for (const map of maps) {
      expect(map).toMatchObject({ wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, channel: 0, flipY: true, anisotropy: 1, rotation: 0 });
      expect(map.repeat.toArray()).toEqual([1, 1]);
      expect(map.offset.toArray()).toEqual([0, 0]);
      expect(map.version).toBeGreaterThan(0);
    }
    const pos = mesh.geometry.getAttribute('position');
    const uv = mesh.geometry.getAttribute('uv');
    for (let index = 0; index < pos.count; index++) {
      // Independent inverse for this fixture, including its off-origin boundary.
      expect(uv.getX(index)).toBeCloseTo((pos.getX(index) / 2 + 20) / (ground.tileSizeMeters[0] * 2), 5);
      expect(uv.getY(index)).toBeCloseTo((pos.getY(index) * 2 + 5) / (ground.tileSizeMeters[1] * 2), 5);
    }
  });

  it.each([
    [{ environment: 'unknown' }, 'concrete-soft-gray'],
    [{ semantic: 'reserved' }, 'concrete-soft-gray'],
    [{ semantic: 'stage' }, 'carpet-charcoal'],
    [{ semantic: 'audience' }, 'paving-warm-gray'],
    [{ semantic: 'checkin' }, 'paving-warm-gray'],
    [{ semantic: 'queue' }, 'paving-warm-gray'],
    [{ semantic: 'parking' }, 'asphalt-charcoal'],
    [{ environment: 'indoor' }, 'wood-warm-oak'],
    [{ purpose: 'performance' }, 'carpet-charcoal'],
    [{ name: '草坪休息区' }, 'grass-moss'],
  ] satisfies Array<[Partial<PlanZone>, PlanGroundSurface['materialId']]>)('old zones resolve %j to %s consistently in 2D and 3D without mutating the plan', (basis, materialId) => {
    const plan = makePlan();
    plan.zones[0] = Object.freeze({ ...plan.zones[0]!, ...basis });
    const before = JSON.stringify(plan);
    const mesh = floor(build(plan));
    expect(mesh.material).toBeInstanceOf(THREE.MeshStandardMaterial);
    expect(mesh.receiveShadow).toBe(true);
    const captureSurfaces = plan.zones.map(images.resolveZoneGroundSurface);
    expect(images.groundSurfacesReady(captureSurfaces)).toBe(false);
    loadMaterial(materialId);
    expect(images.groundSurfacesReady(captureSurfaces)).toBe(true);

    const pattern = { setTransform: vi.fn() };
    const fills: unknown[] = [];
    const raw = {
      fillStyle: '' as unknown, globalAlpha: 1,
      beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), closePath: vi.fn(),
      save: vi.fn(), restore: vi.fn(), stroke: vi.fn(), strokeText: vi.fn(), fillText: vi.fn(),
      fill: () => { fills.push(raw.fillStyle); },
      createPattern: vi.fn(() => pattern),
    };
    const c: PlanCanvasContext = {
      ctx: raw as unknown as CanvasRenderingContext2D,
      viewport: { lng: 120.15, lat: 30.28, zoom: 21, canvasW: 1200, canvasH: 800, bearing: 0.7 },
    };
    drawZoneLayer(c, plan.zones);
    expect(fills[0]).toBe(pattern);
    expect(raw.createPattern).toHaveBeenCalledWith(mesh.material.map!.image, 'repeat');
    expect(mesh.material.map!.image).toBe(imageFor(images.getGroundMaterial(materialId)!.maps.albedo.file));

    // Invert the Canvas image transform at every mesh vertex: image y opposes ENU v.
    const matrix = pattern.setTransform.mock.calls[0]![0] as DOMMatrix2DInit;
    const determinant = matrix.a! * matrix.d! - matrix.b! * matrix.c!;
    const pos = mesh.geometry.getAttribute('position');
    const uv = mesh.geometry.getAttribute('uv');
    for (let index = 0; index < pos.count; index++) {
      const pixel = planPointToPixel({ x: pos.getX(index) / 2 + 20, y: pos.getY(index) * 2 + 5 }, c.viewport);
      const dx = pixel.x - matrix.e!;
      const dy = pixel.y - matrix.f!;
      expect((matrix.d! * dx - matrix.c! * dy) / determinant / 1024).toBeCloseTo(uv.getX(index), 5);
      expect((-matrix.b! * dx + matrix.a! * dy) / determinant / 512).toBeCloseTo(-uv.getY(index), 5);
    }
    expect(JSON.stringify(plan)).toBe(before);
    expect(plan.zones[0]).not.toHaveProperty('groundSurface');
  });

  it('explicit null retains the transparent semantic fill, UVs and no image subscription', () => {
    const plan = makePlan(null);
    const before = JSON.stringify(plan);
    const mesh = floor(build(plan));
    expect(mesh.material).toBeInstanceOf(THREE.MeshBasicMaterial);
    expect(mesh.material).toMatchObject({ opacity: 0.3, transparent: true, depthWrite: false, side: THREE.DoubleSide });
    expect(mesh.material.color.getHexString()).toBe('617f46');
    expect(mesh.receiveShadow).toBe(false);
    expect(images.groundSurfacesReady(plan.zones.map(images.resolveZoneGroundSurface))).toBe(true);
    expect(GroundImage.instances).toHaveLength(0);
    expect(imageCallbacks).toHaveLength(0);
    const pos = mesh.geometry.getAttribute('position');
    const uv = mesh.geometry.getAttribute('uv');
    for (let index = 0; index < pos.count; index++) {
      expect(uv.getX(index)).toBe(pos.getX(index));
      expect(uv.getY(index)).toBe(pos.getY(index));
    }
    expect(JSON.stringify(plan)).toBe(before);
  });

  it.each([90, 180, 270] as const)('%d degrees only rotates shared UVs; polygon, height, topology and border stay unchanged', rotationDeg => {
    const plain = build(makePlan(null));
    const original = floor(build(makePlan(surface)));
    const plan = makePlan({ ...surface, rotationDeg });
    const before = JSON.stringify(plan);
    const group = build(plan);
    const rotated = floor(group);
    expect(geometrySnapshot(rotated)).toEqual(geometrySnapshot(original));
    expect(geometrySnapshot(rotated)).toEqual(geometrySnapshot(floor(plain)));
    expect(border(group)).toHaveLength(2); // Zone and site boundary.
    expect(border(group)).toEqual(border(plain));
    loadMaterial();
    const pos = rotated.geometry.getAttribute('position');
    const uv = rotated.geometry.getAttribute('uv');
    for (let index = 0; index < pos.count; index++) {
      const x = pos.getX(index) / 2 + 20;
      const y = pos.getY(index) * 2 + 5;
      const [a, b] = rotationDeg === 90 ? [y, -x] : rotationDeg === 180 ? [-x, -y] : [-y, x];
      // Tiles038 is non-square (1.1 x 0.55), with default 2x tiles, not a zone bounding box.
      expect(uv.getX(index)).toBeCloseTo(a / (1.1 * 2), 5);
      expect(uv.getY(index)).toBeCloseTo(b / (0.55 * 2), 5);
    }
    expect(JSON.stringify(plan)).toBe(before);
  });

  describe.each([
    { scale: undefined, expectedScale: 2 },
    { scale: 0.25, expectedScale: 0.25 },
    { scale: 1, expectedScale: 1 },
    { scale: 8, expectedScale: 8 },
  ])('surface scale $scale (effective $expectedScale)', ({ scale, expectedScale }) => {
    it.each([0, 90, 180, 270] as const)('matches 2D at every mesh vertex at %s degrees without changing source data', rotationDeg => {
      const selected = Object.freeze({ ...surface, rotationDeg, ...(scale === undefined ? {} : { scale }) });
      const plan = makePlan(selected);
      plan.zones[0] = Object.freeze(plan.zones[0]!);
      const before = JSON.stringify(plan);
      const mesh = floor(build(plan));
      loadMaterial();
      const pattern = { setTransform: vi.fn() };
      const raw = {
        globalAlpha: 1,
        beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), closePath: vi.fn(),
        save: vi.fn(), restore: vi.fn(), stroke: vi.fn(), strokeText: vi.fn(), fillText: vi.fn(), fill: vi.fn(),
        createPattern: vi.fn(() => pattern),
      };
      for (const camera of [{ zoom: 19, bearing: -0.7 }, { zoom: 22, bearing: 1.2 }]) {
        const c: PlanCanvasContext = {
          ctx: raw as unknown as CanvasRenderingContext2D,
          viewport: { lng: 120.1502, lat: 30.2801, anchorLng: 120.15, anchorLat: 30.28, canvasW: 1200, canvasH: 800, ...camera },
        };
        drawZoneLayer(c, plan.zones);
        const calls = pattern.setTransform.mock.calls;
        const matrix = calls[calls.length - 1]![0] as DOMMatrix2DInit;
        const determinant = matrix.a! * matrix.d! - matrix.b! * matrix.c!;
        const pos = mesh.geometry.getAttribute('position');
        const uv = mesh.geometry.getAttribute('uv');
        for (let index = 0; index < pos.count; index++) {
          const x = pos.getX(index) / 2 + 20;
          const y = pos.getY(index) * 2 + 5;
          const [a, b] = rotationDeg === 0 ? [x, y] : rotationDeg === 90 ? [y, -x] : rotationDeg === 180 ? [-x, -y] : [-y, x];
          expect(uv.getX(index)).toBeCloseTo(a / (1.1 * expectedScale), 4);
          expect(uv.getY(index)).toBeCloseTo(b / (0.55 * expectedScale), 4);
          const pixel = planPointToPixel({ x, y }, c.viewport);
          const dx = pixel.x - matrix.e!;
          const dy = pixel.y - matrix.f!;
          expect((matrix.d! * dx - matrix.c! * dy) / determinant / 1024).toBeCloseTo(uv.getX(index), 4);
          expect((-matrix.b! * dx + matrix.a! * dy) / determinant / 512).toBeCloseTo(-uv.getY(index), 4);
          const samples = textureMaps(mesh.material).map(map => {
            expect(map.channel).toBe(0);
            return map.transformUv(new THREE.Vector2(uv.getX(index), uv.getY(index))).toArray();
          });
          expect(samples[1]).toEqual(samples[0]);
          expect(samples[2]).toEqual(samples[0]);
        }
      }
      expect(raw.createPattern).toHaveBeenCalledOnce();
      expect(GroundImage.instances).toHaveLength(3);
      expect(JSON.stringify(plan)).toBe(before);
    });
  });

  it.each([0, 0.4, 1])('opacity %s applies before and after loading without fading outlines or changing geometry', opacity => {
    const plain = build(makePlan(null));
    const plan = makePlan(Object.freeze({ ...surface, opacity, scale: 8 }));
    plan.zones[0] = Object.freeze(plan.zones[0]!);
    const before = JSON.stringify(plan);
    const group = build(plan);
    const mesh = floor(group);
    const material = mesh.material;
    const expected = { opacity, transparent: opacity < 1, depthWrite: opacity === 1 };
    expect(material.map).toBeNull();
    expect(material).toMatchObject(expected);
    expect(geometrySnapshot(mesh)).toEqual(geometrySnapshot(floor(plain)));
    expect(mesh.position.y).toBe(0.062);
    expect(mesh.receiveShadow).toBe(true);
    expect(border(group)).toHaveLength(2);
    expect(border(group)).toEqual(border(plain));
    loadMaterial();
    expect(mesh.material).toBe(material);
    expect(material).toMatchObject(expected);
    expect(textureMaps(material).every(map => map instanceof THREE.Texture)).toBe(true);
    expect(border(group)).toEqual(border(plain));
    expect(JSON.stringify(plan)).toBe(before);
  });

  it('keeps image row orientation consistent with the 2D north-up pattern for every channel', () => {
    const mesh = floor(build(makePlan({ ...surface, rotationDeg: 90 })));
    loadMaterial();
    // Image-space fraction (s,t) maps to ENU (sin(theta)*height*t, cos(theta)*width*s)
    // at 90 degrees: x = height*t, y = width*s. Canvas image-y opposes ENU v.
    const point = { x: 0.55 * 2 * 0.3, y: 1.1 * 2 * 0.2 };
    const uv = images.groundSurfaceUv(point, [1.1, 0.55], 90, 2);
    for (const texture of textureMaps(mesh.material)) {
      const sourcePixel = texture.transformUv(new THREE.Vector2(...uv));
      expect(sourcePixel.x).toBeCloseTo(0.2);
      expect(sourcePixel.y).toBeCloseTo(0.3);
    }
  });

  it.each([0.25, 2, 8])('uses the same ENU origin across adjacent zones at scale %s', scale => {
    const plan = makePlan({ ...surface, scale, rotationDeg: 90 });
    plan.zones.push({ ...plan.zones[0]!, id: 'neighbor', polygon: [{ x: 18, y: -6 }, { x: 26, y: -6 }, { x: 26, y: 8 }, { x: 18, y: 8 }] });
    const group = build(plan);
    const left = floor(group);
    const right = floor(group, 'neighbor');
    const uvAt = (mesh: THREE.Mesh, x: number, y: number) => {
      const pos = mesh.geometry.getAttribute('position');
      const uv = mesh.geometry.getAttribute('uv');
      const index = Array.from({ length: pos.count }, (_, i) => i).find(i => pos.getX(i) === (x - 20) * 2 && pos.getY(i) === (y - 5) / 2)!;
      return [uv.getX(index), uv.getY(index)];
    };
    expect(uvAt(left, 18, -6)).toEqual(uvAt(right, 18, -6));
    expect(uvAt(left, 18, 8)).toEqual(uvAt(right, 18, 8));
  });

  it('clamped geometry gets UVs at its final plan location; unclamped ground is not squeezed into the shell', () => {
    const plan = makePlan(surface);
    plan.zones[0]!.polygon = [{ x: 6, y: -14 }, { x: 16, y: -14 }, { x: 16, y: 4 }, { x: 6, y: 4 }];
    for (const clampPoints of [true, false]) {
      const mesh = floor(build(plan, clampPoints));
      const uv = mesh.geometry.getAttribute('uv');
      const us = Array.from({ length: uv.count }, (_, i) => uv.getX(i));
      const vs = Array.from({ length: uv.count }, (_, i) => uv.getY(i));
      expect(Math.min(...us)).toBeCloseTo((clampPoints ? 10 : 6) / (1.1 * 2), 5);
      expect(Math.min(...vs)).toBeCloseTo((clampPoints ? -10 : -14) / (0.55 * 2), 5);
    }
  });

  it('late albedo resets the swatch to white without rebuilding or repeatedly recompiling the material', () => {
    const mesh = floor(build(makePlan(surface)));
    const material = mesh.material;
    const ground = images.getGroundMaterial(surface.materialId)!;
    const before = material.version;
    imageFor(ground.maps.normal.file).succeed();
    imageFor(ground.maps.roughness.file).succeed();
    expect(material.map).toBeNull();
    expect(material.color.getHexString()).toBe(ground.swatch.slice(1));
    imageFor(ground.maps.albedo.file).succeed();
    expect(material.color.getHex()).toBe(0xffffff);
    expect(mesh.material).toBe(material);
    expect(material.version).toBeGreaterThan(before);
    const loadedVersion = material.version;
    const maps = textureMaps(material);
    const textureVersions = maps.map(map => map.version);
    imageCallbacks[0]!();
    imageCallbacks[0]!();
    expect(material.version).toBe(loadedVersion);
    expect(textureMaps(material)).toEqual(maps);
    expect(maps.map(map => map.version)).toEqual(textureVersions);
    expect(unsubscribes).toHaveLength(1);
  });

  it('failed channels keep a real fallback and explicit retries hydrate the same material', () => {
    const mesh = floor(build(makePlan(surface)));
    const material = mesh.material;
    const ground = images.getGroundMaterial(surface.materialId)!;
    for (const image of [...GroundImage.instances]) image.fail();
    expect(images.groundMaterialHasImageError(surface.materialId)).toBe(true);
    expect(textureMaps(material)).toEqual([null, null, null]);
    expect(material.color.getHexString()).toBe(ground.swatch.slice(1));
    const version = material.version;
    imageCallbacks[0]!();
    expect(GroundImage.instances).toHaveLength(3); // No auto-retry loop on error notifications.
    expect(material.version).toBe(version);
    images.retryGroundMaterialImages(surface.materialId);
    expect(GroundImage.instances).toHaveLength(6);
    loadMaterial();
    expect(mesh.material).toBe(material);
    expect(textureMaps(material).every(map => map instanceof THREE.Texture)).toBe(true);
    expect(images.groundMaterialHasImageError(surface.materialId)).toBe(false);
    expect(material.color.getHex()).toBe(0xffffff);
  });

  it('disposing loaded material releases its three textures and unsubscribes exactly once', () => {
    const material = floor(build(makePlan(surface))).material;
    loadMaterial();
    const disposed = textureMaps(material).map(map => vi.spyOn(map, 'dispose'));
    material.dispose();
    material.dispose();
    expect(unsubscribes[0]).toHaveBeenCalledTimes(1);
    for (const dispose of disposed) expect(dispose).toHaveBeenCalledTimes(1);
    expect(textureMaps(material)).toEqual([null, null, null]);
  });

  it.each([false, true])('dispose before all images complete (partial=%s) prevents maps reattaching', partial => {
    const material = floor(build(makePlan(surface))).material;
    const ground = images.getGroundMaterial(surface.materialId)!;
    if (partial) imageFor(ground.maps.albedo.file).succeed();
    const oldMap = material.map;
    const dispose = oldMap && vi.spyOn(oldMap, 'dispose');
    material.dispose();
    const version = material.version;
    for (const image of [...GroundImage.instances]) image.succeed();
    // Even a callback copied before unsubscribe cannot revive a disposed material.
    imageCallbacks[0]!();
    expect(material.version).toBe(version);
    expect(textureMaps(material)).toEqual([null, null, null]);
    expect(unsubscribes[0]).toHaveBeenCalledTimes(1);
    if (dispose) expect(dispose).toHaveBeenCalledTimes(1);
  });

  it('multiple zones share images, not materials or textures; disposing one leaves the other usable', () => {
    const plan = makePlan(surface);
    plan.zones.unshift({ ...plan.zones[0]!, id: 'neighbor', groundSurface: { ...surface, rotationDeg: 90 } });
    const group = build(plan);
    const first = floor(group).material;
    const second = floor(group, 'neighbor').material;
    loadMaterial();
    expect(first).not.toBe(second);
    expect(GroundImage.instances).toHaveLength(3);
    const firstMaps = textureMaps(first);
    const secondMaps = textureMaps(second);
    const secondDisposals = secondMaps.map(map => vi.spyOn(map, 'dispose'));
    firstMaps.forEach((map, index) => {
      expect(map).not.toBe(secondMaps[index]);
      expect(map.image).toBe(secondMaps[index]!.image);
    });
    firstMaps[0]!.repeat.set(7, 9);
    expect(secondMaps[0]!.repeat.toArray()).toEqual([1, 1]);
    first.dispose();
    for (const dispose of secondDisposals) expect(dispose).not.toHaveBeenCalled();
    expect(textureMaps(second)).toEqual(secondMaps);
    imageCallbacks.forEach(callback => callback());
    expect(textureMaps(first)).toEqual([null, null, null]);
    expect(textureMaps(second)).toEqual(secondMaps);
    const fresh = floor(build(makePlan(surface))).material;
    expect(fresh.map).not.toBe(second.map);
    expect(fresh.map!.image).toBe(second.map!.image);
    expect(GroundImage.instances).toHaveLength(3);
  });

  it('changing surface does not move facilities, indoor walls or the building floor at y=.06', () => {
    const plan = makePlan(null);
    plan.zones[0]!.environment = 'indoor';
    plan.buildings = [{ id: 'building-1', points: [{ x: 20, y: -4 }, { x: 26, y: -4 }, { x: 26, y: 6 }, { x: 20, y: 6 }] }];
    plan.facilities = [
      { id: 'door-1', templateId: 'icon:door', name: '门', position: { x: 23, y: -4 }, rotationDeg: 0, size: { width: 1.2, depth: 0.1 }, notes: '' },
      { id: 'tent-1', templateId: 'tent', name: '帐篷', position: { x: 15, y: 0 }, rotationDeg: 90, size: { width: 3, depth: 3 }, notes: '' },
    ];
    const before = build(plan);
    const textured = structuredClone(plan);
    textured.zones[0]!.groundSurface = surface;
    const after = build(textured);
    const rest = (group: THREE.Group) => {
      const meshes: unknown[] = [];
      group.traverse(object => {
        if (object instanceof THREE.Mesh && !object.userData.planZoneId && !(object as THREE.Mesh & { isLine2?: boolean }).isLine2) {
          meshes.push({ name: object.name, userData: object.userData, geometry: geometrySnapshot(object) });
        }
      });
      return meshes;
    };
    expect(rest(after)).toEqual(rest(before));
    const building = after.children.find(child => child.userData.planBuildingId === 'building-1') as THREE.Mesh;
    expect(building.position.y).toBe(0.06);
    expect(building.material).toBeInstanceOf(THREE.MeshBasicMaterial);
    expect(after.getObjectByName('plan-indoor-walls')).toBeDefined();
  });
});
