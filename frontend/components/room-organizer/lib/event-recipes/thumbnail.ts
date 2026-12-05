import { createStarterOutdoorPlan } from '../outdoor-project-store';
import { compositionEnvelope } from './compositions';
import { fillZone } from './layout/fill';
import { compositionById } from './registry';
import type { CatalogResolution, ZoneRecipeDef } from './types';

export function recipeThumbnail(recipe: ZoneRecipeDef, catalog: CatalogResolution) {
  const composition = recipe.unit ? compositionById(recipe.unit.composition) : undefined;
  const envelope = composition ? compositionEnvelope(composition, catalog) : null;
  const inset = recipe.layout.insetM;
  const width = Math.max(12, recipe.minSideM, Math.sqrt(recipe.area.minM2 * 1.4),
    envelope ? envelope.width * 3 + (recipe.unit?.gapM[0] ?? 0) * 2 + inset * 2 + (recipe.unit?.aisles?.centerWidthM ?? 0) : 0);
  const depth = Math.max(10, recipe.minSideM, recipe.area.minM2 / width,
    envelope ? envelope.depth * 2 + (recipe.unit?.gapM[1] ?? 0) + inset * 2 + (recipe.layout.reserveBackM ?? 0) : 0);
  const polygon = [{ x: 0, y: 0 }, { x: width, y: 0 }, { x: width, y: depth }, { x: 0, y: depth }];
  const zone = {
    id: '00000000-0000-4000-8000-000000000001', name: recipe.label,
    semantic: recipe.semantic, purpose: recipe.purpose, polygon, notes: '',
  };
  const count = recipe.params.find(param => param.key === 'count');
  // A bounded sample explains the recipe; it never uses or writes the user's zone.
  const output = fillZone(recipe, {
    id: recipe.id, version: recipe.version, seed: 0,
    params: count ? { count: Math.max(count.min, Math.min(6, count.max)) } : {},
  }, {
    plan: { ...createStarterOutdoorPlan(), zones: [zone] }, zone, polygon,
    frontDeg: 90, catalog, noPaving: true, limits: { maxFacilities: 72 },
  });
  return { width, depth, facilities: output.facilities, missing: output.report.components.some(item => item.status === 'missing-catalog') };
}
