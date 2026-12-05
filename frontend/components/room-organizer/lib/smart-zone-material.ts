import type { SmartZonePattern } from './smart-zone-layout';

type MaterialChoice = { templateId: string; name: string };

/** Match catalog words, not substrings such as the "table" inside "portable". */
function materialWords(choice: MaterialChoice): Set<string> {
  return new Set(`${choice.templateId} ${choice.name}`.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean));
}

function isUnrelatedFacility(choice: MaterialChoice): boolean {
  return /chair-o-planes|evacuation|wheelchair|toilet|cabin|旋转飞椅|疏散椅|轮椅|厕所|舱房/i.test(`${choice.templateId} ${choice.name}`);
}

export function matchesSmartZonePattern(choice: MaterialChoice, pattern: SmartZonePattern): boolean {
  if (pattern === 'recipe') return false;
  if (isUnrelatedFacility(choice)) return false;
  const words = materialWords(choice);
  if (pattern === 'seating') return ['chair', 'chairs', 'seat', 'seats', 'seating'].some(word => words.has(word)) || /椅子|折叠椅|座椅|座位/.test(choice.name);
  if (pattern === 'banquet') return ['table', 'tables'].some(word => words.has(word)) || /桌/.test(choice.name);
  return ['booth', 'booths', 'kiosk', 'stall', 'stalls'].some(word => words.has(word)) || /展位|摊位|摊棚/.test(choice.name);
}

export function isSmartZoneMaterialChoice(choice: MaterialChoice): boolean {
  if (isUnrelatedFacility(choice)) return false;
  return (['seating', 'banquet', 'booths'] as const).some(pattern => matchesSmartZonePattern(choice, pattern))
    || materialWords(choice).has('tent') || /帐篷/.test(choice.name);
}
