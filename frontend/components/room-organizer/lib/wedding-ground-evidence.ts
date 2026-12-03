import type { OutdoorMapContext } from './outdoor-agent-contract';
import type { PlanRect } from './wedding-spatial';
import type { PlanPoint } from '../../../../supabase/functions/_shared/site-plan';

export type WeddingGroundArea = { name: string; kind: 'lawn' | 'paved'; ring: PlanPoint[] };
const paved = new Set(['paved', 'paving_stones', 'concrete', 'concrete:plates', 'concrete:lanes', 'asphalt', 'sett']);

/** Read explicit surface evidence only. A park outline is not itself a lawn or a surfaced plaza. */
export function weddingGroundEvidence(areas: ReturnType<NonNullable<OutdoorMapContext['openAreas']>>): WeddingGroundArea[] {
  return areas.flatMap(({ name, ring, tags }): WeddingGroundArea[] => {
    if (ring.length < 3 || ring.length > 4096 || !ring.every(point => Number.isFinite(point.x) && Number.isFinite(point.y))
      || [tags.access, tags.foot].some(tag => /^(?:no|private|customers|permit|destination|delivery|employees)$/u.test(tag ?? ''))
      || tags.amenity === 'parking' || tags.indoor === 'yes' || tags.leisure === 'pitch') return [];
    const kind = paved.has(tags.surface ?? '') ? 'paved'
      : tags.surface === 'grass' || (!tags.surface && (tags.landcover === 'grass' || tags.landuse === 'grass')) ? 'lawn'
        : null;
    return kind ? [{ name: name.trim() || (kind === 'lawn' ? '地图草坪' : '地图铺装'), kind, ring }] : [];
  }).slice(0, 128);
}

/** Polygon coverage of a candidate rectangle, not its bbox or center point. */
export function groundCoverage(rect: PlanRect, ring: PlanPoint[]): number {
  let clipped = ring;
  const clip = (axis: 'x' | 'y', extent: number, sign: number) => {
    const next: PlanPoint[] = [];
    for (let i = 0; i < clipped.length; i++) {
      const a = clipped[(i + clipped.length - 1) % clipped.length]!, b = clipped[i]!;
      const inA = sign * (a[axis] - extent) >= 0, inB = sign * (b[axis] - extent) >= 0;
      if (inA !== inB) {
        const portion = (extent - a[axis]) / (b[axis] - a[axis]);
        next.push({ x: a.x + portion * (b.x - a.x), y: a.y + portion * (b.y - a.y) });
      }
      if (inB) next.push(b);
    }
    clipped = next;
  };
  clip('x', rect.w, 1);
  clip('x', rect.e, -1);
  clip('y', rect.s, 1);
  clip('y', rect.n, -1);
  const extent = (rect.e - rect.w) * (rect.n - rect.s);
  if (extent <= 0 || clipped.length < 3) return 0;
  const twice = clipped.reduce((area, point, index) => {
    const other = clipped[(index + 1) % clipped.length]!;
    return area + (point.x - rect.w) * (other.y - rect.s) - (other.x - rect.w) * (point.y - rect.s);
  }, 0);
  return Math.min(1, Math.abs(twice) / (2 * extent));
}

export function preferredGround(rect: PlanRect, areas: readonly WeddingGroundArea[], kind: WeddingGroundArea['kind']): WeddingGroundArea | null {
  let choice: WeddingGroundArea | null = null;
  let best = 0.7;
  for (const area of areas) {
    const coverage = groundCoverage(rect, area.ring);
    // Conflicting strong surface evidence is an unknown, not a license to choose either label.
    if (area.kind !== kind && coverage >= 0.3) return null;
    if (area.kind === kind && coverage >= best) { choice = area; best = coverage; }
  }
  return choice;
}
