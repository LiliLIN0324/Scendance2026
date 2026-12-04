import { describe, it, expect } from 'vitest';
import {
  materialChangeSchema,
  assetCustomizationRequestSchema,
} from '../supabase/functions/_shared/asset-customization-contract.ts';

const sha = 'a'.repeat(64);

describe('material change contract guards', () => {
  it('rejects an empty material change body', () => {
    expect(materialChangeSchema.safeParse({}).success).toBe(false);
  });

  it.each([
    ['baseColor', { baseColor: '#ffffff' }],
    ['metallic', { metallic: 0.1 }],
    ['roughness', { roughness: 0.8 }],
    ['texture removal', { removeBaseColorTexture: true }],
    ['combined fields', { baseColor: '#808080', metallic: 0.1, roughness: 0.8 }],
  ])('accepts a valid single change: %s', (_label, change) => {
    expect(materialChangeSchema.safeParse(change).success).toBe(true);
  });

  it.each([
    ['metallic above 1', { metallic: 1.5 }],
    ['metallic below 0', { metallic: -0.2 }],
    ['roughness above 1', { roughness: 1.2 }],
    ['roughness below 0', { roughness: -0.1 }],
    ['short color', { baseColor: '#fff' }],
    ['non-hex color', { baseColor: 'red' }],
    ['texture removal must be literal true', { removeBaseColorTexture: false }],
  ])('rejects an out-of-range or malformed change: %s', (_label, change) => {
    expect(materialChangeSchema.safeParse(change).success).toBe(false);
  });

  it('normalizes a valid upper-case color to lower case', () => {
    expect(materialChangeSchema.parse({ baseColor: '#FFFFFF' }).baseColor).toBe('#ffffff');
  });
});

describe('asset customization request contract guards', () => {
  const valid = () => ({
    requestId: crypto.randomUUID(),
    sourceSha256: sha,
    materialIndices: [0],
    baseColor: '#ffffff',
  });

  it('accepts a valid request', () => {
    expect(assetCustomizationRequestSchema.safeParse(valid()).success).toBe(true);
  });

  it('rejects a body that selects slots but changes nothing', () => {
    const { baseColor: _drop, ...rest } = valid();
    expect(assetCustomizationRequestSchema.safeParse(rest).success).toBe(false);
  });

  it.each([
    ['short hash', 'a'.repeat(63)],
    ['upper-case hash', 'A'.repeat(64)],
    ['non-hex hash', 'g'.repeat(64)],
  ])('rejects a malformed source sha256: %s', (_label, sourceSha256) => {
    expect(assetCustomizationRequestSchema.safeParse({ ...valid(), sourceSha256 }).success).toBe(false);
  });

  it.each([
    ['empty slot list', { materialIndices: [] }],
    ['duplicated slots', { materialIndices: [0, 0] }],
    ['negative slot', { materialIndices: [-1] }],
    ['slot above 63', { materialIndices: [64] }],
    ['non-integer slot', { materialIndices: [0.5] }],
  ])('rejects an invalid material slot selection: %s', (_label, patch) => {
    expect(assetCustomizationRequestSchema.safeParse({ ...valid(), ...patch }).success).toBe(false);
  });

  it('rejects an unknown extra field', () => {
    expect(
      assetCustomizationRequestSchema.safeParse({ ...valid(), imageUrl: 'https://attacker.test/x.png' }).success,
    ).toBe(false);
  });

  it('rejects a non-uuid request id', () => {
    expect(assetCustomizationRequestSchema.safeParse({ ...valid(), requestId: 'not-a-uuid' }).success).toBe(false);
  });
});
