import { describe, it, expect } from 'vitest';
import {
  ONEPLAN_TEMPLATE_PREFIX,
  ONEPLAN_PLACEABLE_TEMPLATE_IDS,
  isOneplanPlaceableTemplateId,
  parseOneplanTemplateId,
} from '../supabase/functions/_shared/oneplan-whitelist.ts';

describe('oneplan template id parsing guards', () => {
  it('splits a well-formed oneplan id into kind and slug', () => {
    const sample = ONEPLAN_PLACEABLE_TEMPLATE_IDS[0]!;
    expect(parseOneplanTemplateId(sample)).toMatchObject({
      kind: expect.any(String),
      slug: expect.any(String),
    });
  });

  it.each([
    ['no oneplan prefix', 'booth-2x2'],
    ['prefix but no separator', 'oneplan:slug-only'],
    ['separator immediately after prefix', 'oneplan::slug'],
    ['empty input', ''],
  ])('returns null for: %s', (_label, templateId) => {
    expect(parseOneplanTemplateId(templateId)).toBeNull();
  });

  it('prefix constant matches the parser gate', () => {
    expect(ONEPLAN_TEMPLATE_PREFIX).toBe('oneplan:');
  });
});

describe('oneplan placeable whitelist membership', () => {
  it('accepts a listed template and rejects unknown or built-in ids', () => {
    const sample = ONEPLAN_PLACEABLE_TEMPLATE_IDS[0]!;
    expect(isOneplanPlaceableTemplateId(sample)).toBe(true);
    expect(isOneplanPlaceableTemplateId(`${ONEPLAN_TEMPLATE_PREFIX}icon:not-listed`)).toBe(false);
    expect(isOneplanPlaceableTemplateId('booth-2x2')).toBe(false);
  });
});
