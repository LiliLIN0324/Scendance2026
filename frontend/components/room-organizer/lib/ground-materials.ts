import manifest from '../../../public/assets/ground/v1/manifest.json';
import type { PlanGroundSurface, PlanZone } from '../../../../supabase/functions/_shared/site-plan';

export const groundMaterials = manifest.materials;
export type GroundMaterial = (typeof groundMaterials)[number];

export function getGroundMaterial(id: string): GroundMaterial | undefined {
  return groundMaterials.find(material => material.id === id);
}

type ZoneGroundInput = Pick<PlanZone, 'name'> & {
  [K in 'semantic' | 'environment' | 'purpose' | 'groundSurface']?: PlanZone[K] | undefined;
};

export function recommendZoneGroundSurface(zone: ZoneGroundInput): PlanGroundSurface {
  const name = zone.name;
  let materialId: PlanGroundSurface['materialId'] = 'concrete-soft-gray';
  if (/调音|音控|总控|声控|\bfoh\b/i.test(name)) materialId = 'carpet-charcoal';
  else if (/用餐|餐饮|宴会|餐叙|餐区|\bdining\b|\bbanquet\b/i.test(name)) materialId = 'wood-warm-oak';
  else if (/通道|步道|人行|走廊|入口广场|\bwalkway\b|\bcorridor\b/i.test(name)) materialId = 'paving-warm-gray';
  else if (/休闲|休息|野餐|草坪|\blounge\b|\bpicnic\b/i.test(name)) materialId = zone.environment === 'indoor' || zone.semantic === 'indoor' ? 'wood-warm-oak' : 'grass-moss';
  else if (zone.semantic === 'stage' || zone.purpose === 'performance') materialId = 'carpet-charcoal';
  else if (zone.semantic === 'parking') materialId = 'asphalt-charcoal';
  else if (zone.semantic === 'vip') materialId = 'carpet-sand';
  else if (zone.semantic === 'indoor' || zone.environment === 'indoor' || zone.purpose === 'exhibition') materialId = 'wood-warm-oak';
  else if (zone.semantic === 'queue' || zone.semantic === 'checkin' || zone.semantic === 'audience' || zone.purpose === 'market' || zone.purpose === 'audience') materialId = 'paving-warm-gray';
  return { materialId, rotationDeg: 0 };
}

export function resolveZoneGroundSurface(zone: ZoneGroundInput): PlanGroundSurface | null {
  return zone.groundSurface === undefined ? recommendZoneGroundSurface(zone) : zone.groundSurface;
}

export function withRecommendedZoneGround(zone: PlanZone): PlanZone {
  if (zone.groundSurface !== undefined) return zone;
  return { ...zone, groundSurface: recommendZoneGroundSurface(zone) };
}

export function groundAssetUrl(file: string): string {
  return `/assets/ground/v1/${file}`;
}

export function groundSurfaceScale(surface: PlanGroundSurface): number {
  return surface.scale ?? 2;
}

export function groundSurfaceOpacity(surface: PlanGroundSurface): number {
  return surface.opacity ?? 1;
}

export function groundSurfaceUv(
  point: { x: number; y: number },
  tileSizeMeters: readonly number[],
  rotationDeg: number,
  scale = 1,
): [number, number] {
  const angle = rotationDeg * Math.PI / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return [
    (cos * point.x + sin * point.y) / (tileSizeMeters[0] * scale),
    (-sin * point.x + cos * point.y) / (tileSizeMeters[1] * scale),
  ];
}

type GroundImageEntry = {
  image: HTMLImageElement;
  status: 'loading' | 'ready' | 'error';
};

const images = new Map<string, GroundImageEntry>();
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

export function subscribeGroundImages(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function requestGroundImage(file: string): HTMLImageElement | null {
  const cached = images.get(file);
  if (cached) return cached.status === 'ready' ? cached.image : null;
  if (typeof Image === 'undefined') return null;
  const image = new Image();
  const entry: GroundImageEntry = { image, status: 'loading' };
  images.set(file, entry);
  image.onload = () => {
    entry.status = image.naturalWidth > 0 && image.naturalHeight > 0 ? 'ready' : 'error';
    image.onload = null;
    image.onerror = null;
    notify();
  };
  image.onerror = () => {
    entry.status = 'error';
    image.onload = null;
    image.onerror = null;
    notify();
  };
  image.src = groundAssetUrl(file);
  return entry.status === 'ready' ? image : null;
}

export function groundMaterialHasImageError(id: string): boolean {
  const material = getGroundMaterial(id);
  return !!material && Object.values(material.maps).some(map => images.get(map.file)?.status === 'error');
}

export function retryGroundMaterialImages(id: string): void {
  const material = getGroundMaterial(id);
  if (!material) return;
  for (const map of Object.values(material.maps)) {
    if (images.get(map.file)?.status !== 'error') continue;
    images.delete(map.file);
    requestGroundImage(map.file);
  }
  notify();
}

export function groundSurfacesReady(
  surfaces: readonly (PlanGroundSurface | null | undefined)[],
  channels: 'albedo' | 'all' = 'all',
): boolean {
  const files = new Set(surfaces.flatMap(surface => {
    const material = surface && getGroundMaterial(surface.materialId);
    if (!material) return [];
    return channels === 'albedo' ? [material.maps.albedo.file] : Object.values(material.maps).map(map => map.file);
  }));
  const loaded = [...files].map(file => requestGroundImage(file));
  return loaded.every(image => image !== null);
}
