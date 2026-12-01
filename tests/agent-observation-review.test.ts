/** 仅验证待审阅 SQL；并不把审阅稿当作已部署迁移。 */
import { readFileSync } from 'node:fs';
import { vi } from 'vitest';
vi.mock('./fixtures.ts', async importOriginal => {
  const original=await importOriginal<typeof import('./fixtures.ts')>();
  return {...original,database:async (...args:Parameters<typeof original.database>)=>{
    const fixture=await original.database(...args);
    await fixture.db.exec(readFileSync(new URL('../docs/contracts/2026-12-01-agent-observation-whitelist-review.sql',import.meta.url),'utf8'));
    return fixture;
  }};
});
await import('./agent-events.test.ts');
