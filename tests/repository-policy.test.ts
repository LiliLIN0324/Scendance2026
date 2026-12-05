import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  auditRepository, checkRepositoryPolicy, forbiddenArtifact,
  GEOMETRY_BASELINES, normalizedDigest, REQUIRED_PROVENANCE,
} from '../scripts/repository-policy.ts';

const root = fileURLToPath(new URL('../', import.meta.url));
const tracked = [...Object.keys(GEOMETRY_BASELINES), ...REQUIRED_PROVENANCE];
const original = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

describe('repository policy', () => {
  it.each([
    '.env', '.env.local', 'frontend/.env.production', '.r2.env', '.env.example.backup',
    'nested/.ENV.LOCAL', 'node_modules/lib/index.js', 'frontend/.next/server.js',
    'frontend/.next-ci/server.js', 'frontend/.next.bak-1/cache.json',
    'frontend/out/index.html', '.temp/probe.json', 'exports/scene.glb',
    'frontend/tsconfig.tsbuildinfo', 'frontend\\.env.local',
  ])('rejects an explicitly staged forbidden artifact: %s', path => {
    expect(forbiddenArtifact(path)).not.toBeNull();
    expect(checkRepositoryPolicy([...tracked, path], original)).toContain(`${path}: ${forbiddenArtifact(path)}`);
  });

  it.each([
    '.env.example', 'frontend/.env.example', '.r2.env.example', 'src/environment.ts',
    'docs/exports.md', 'frontend/app/view/page.tsx', 'package-lock.json',
  ])('allows source and environment templates: %s', path => {
    expect(forbiddenArtifact(path)).toBeNull();
  });

  it('pins geometry without depending on checkout line endings', () => {
    for (const [path, digest] of Object.entries(GEOMETRY_BASELINES)) {
      const lf = original(path).replaceAll('\r\n', '\n');
      expect(normalizedDigest(lf)).toBe(digest);
      expect(normalizedDigest(lf.replaceAll('\n', '\r\n'))).toBe(digest);
    }
  });

  it.each(Object.keys(GEOMETRY_BASELINES))('rejects geometry changes and removals: %s', path => {
    expect(checkRepositoryPolicy(tracked, file => original(file) + (file === path ? '\n' : '')))
      .toContain(`${path}: protected geometry baseline changed`);
    expect(checkRepositoryPolicy(tracked.filter(file => file !== path), original))
      .toContain(`${path}: geometry baseline is not tracked`);
    expect(checkRepositoryPolicy(tracked, file => {
      if (file === path) throw new Error('ENOENT');
      return original(file);
    })).toContain(`${path}: geometry baseline is missing`);
  });

  it.each(REQUIRED_PROVENANCE)('rejects missing or empty provenance: %s', path => {
    expect(checkRepositoryPolicy(tracked.filter(file => file !== path), original))
      .toContain(`${path}: required provenance is not tracked`);
    expect(checkRepositoryPolicy(tracked, file => file === path ? '  \n' : original(file)))
      .toContain(`${path}: required provenance is empty`);
    expect(checkRepositoryPolicy(tracked, file => {
      if (file === path) throw new Error('ENOENT');
      return original(file);
    })).toContain(`${path}: required provenance is missing`);
  });

  it('checks the actual index and worktree', () => {
    expect(auditRepository(root)).toEqual([]);
  });
});
