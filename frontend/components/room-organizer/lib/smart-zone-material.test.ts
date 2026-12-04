import { expect, it } from 'vitest';
import { isSmartZoneMaterialChoice, matchesSmartZonePattern } from './smart-zone-material';

it.each([
  ['oneplan:scale-fg:accessible-portable-toilet', '无障碍便携厕所'],
  ['oneplan:scale-fg:portable-toilet', '便携厕所'],
  ['oneplan:scale-fg:portable-cabin', '便携舱房'],
  ['oneplan:scale-fg:chair-o-planes', '旋转飞椅'],
  ['oneplan:icon:evacuation-chair', '疏散椅'],
])('真实目录中的 %s 不自动进入桌椅或展位候选', (templateId, name) => {
  const choice = { templateId, name };
  expect(isSmartZoneMaterialChoice(choice)).toBe(false);
  expect(matchesSmartZonePattern(choice, 'seating')).toBe(false);
  expect(matchesSmartZonePattern(choice, 'banquet')).toBe(false);
});

it.each([
  ['oneplan:scale-fg:folding-chair', '折叠椅', 'seating'],
  ['oneplan:scale-fg:round-table', '圆桌', 'banquet'],
  ['oneplan:scale-fg:portable-table', '便携桌', 'banquet'],
  ['booth-2x2', '市集摊位', 'booths'],
] as const)('实际物料 %s 按词匹配用途', (templateId, name, pattern) => {
  expect(isSmartZoneMaterialChoice({ templateId, name })).toBe(true);
  expect(matchesSmartZonePattern({ templateId, name }, pattern)).toBe(true);
});
