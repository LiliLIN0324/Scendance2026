import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const GEOMETRY_BASELINES = {
  'frontend/components/room-organizer/three/scan-placement.ts':
    'd9b8eb0e8e9c7651c370f1f26f2aa41c0475947207dedfa653ce8ce3b4834139',
  'frontend/components/room-organizer/three/furniture-builders.ts':
    '74c46120cd4d7d4ea5f4f9bf732533fdc4edcde51424ea65ae15a1b111da3b1d',
} as const;

export const REQUIRED_PROVENANCE = ['frontend/UPSTREAM-LICENSE', 'ASSET-SOURCES.md'];

export function forbiddenArtifact(path: string): string | null {
  const normalized = path.replaceAll('\\', '/');
  const parts = normalized.split('/');
  const name = parts.at(-1)!.toLowerCase();
  if (/(^|\.)env($|\.)/.test(name) && !name.endsWith('.env.example') && name !== '.env.example') {
    return 'private environment file';
  }
  if (parts.some(part => /^(node_modules|\.next(?:[-.].*)?|out|\.temp|exports)$/i.test(part))) {
    return 'dependency, build or scratch output';
  }
  if (name.endsWith('.tsbuildinfo')) return 'TypeScript build cache';
  return null;
}

export function normalizedDigest(content: string): string {
  return createHash('sha256').update(content.replaceAll('\r\n', '\n')).digest('hex');
}

export function checkRepositoryPolicy(
  tracked: string[],
  readText: (path: string) => string,
): string[] {
  const failures: string[] = [];
  for (const path of tracked) {
    const reason = forbiddenArtifact(path);
    if (reason) failures.push(`${path}: ${reason}`);
  }
  for (const path of REQUIRED_PROVENANCE) {
    if (!tracked.includes(path)) failures.push(`${path}: required provenance is not tracked`);
    else {
      try {
        if (!readText(path).trim()) failures.push(`${path}: required provenance is empty`);
      } catch {
        failures.push(`${path}: required provenance is missing`);
      }
    }
  }
  for (const [path, expected] of Object.entries(GEOMETRY_BASELINES)) {
    if (!tracked.includes(path)) {
      failures.push(`${path}: geometry baseline is not tracked`);
      continue;
    }
    try {
      if (normalizedDigest(readText(path)) !== expected) {
        failures.push(`${path}: protected geometry baseline changed`);
      }
    } catch {
      failures.push(`${path}: geometry baseline is missing`);
    }
  }
  return failures;
}

export function auditRepository(root: string): string[] {
  const tracked = execFileSync('git', ['ls-files', '-z', '--cached'], {
    cwd: root, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024,
  }).split('\0').filter(Boolean);
  return checkRepositoryPolicy(tracked, path => readFileSync(resolve(root, path), 'utf8'));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const failures = auditRepository(root);
  if (failures.length) {
    console.error(failures.join('\n'));
    process.exitCode = 1;
  } else {
    console.log(`${basename(root)} repository policy: PASS (artifact paths, geometry pins, provenance presence)`);
  }
}
