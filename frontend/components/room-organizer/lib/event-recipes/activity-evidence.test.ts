import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createStarterOutdoorPlan } from '../outdoor-project-store';
import { renderMatrixMarkdown, runActivityMatrix, type ActivityMatrixRecord } from './activity-acceptance';
import { buildEventLayout } from './event-layout';
import type { SitePlanData } from '../../../../../supabase/functions/_shared/site-plan';

/* eslint-disable no-console -- 证据生成器要把矩阵读数打进 CI 日志，本地看图前先对一眼数字。 */

/**
 * 证据生成：把 R7 的活动矩阵与三个代表场景的真实方案写到 `docs/evidence/recipes-2026-12-05/`。
 *
 * 口径：
 * - 这里写的是**真实跑出来的**方案 JSON（buildEventLayout 的输出），不是手写的示意。
 * - 目录默认被 .gitignore 排除（见 .gitignore「docs/evidence」白名单规则），
 *   证据文件是本机可复现产物；可评审的是本文件与 activity-acceptance.test.ts 的断言。
 * - 本地纯函数层证据。不含真实模型、真实云端保存、真实分享 / 导出——那几层在 §17.2 单列。
 */

const evidenceDir = join(process.cwd(), '..', 'docs', 'evidence', 'recipes-2026-12-05');

const representatives = [
  { id: 'market', label: '集市', guests: 300, text: '做一场300人的户外市集，带手作和餐饮' },
  { id: 'tech-conference', label: '科技大会', guests: 400, text: '办一场400人的科技大会，有主论坛和签到' },
  { id: 'music-festival', label: '音乐节', guests: 800, text: '办一场800人的户外音乐节，站席观演，有后台' },
];

function representativePlan(): SitePlanData {
  const boundary = [{ x: 0, y: 0 }, { x: 70, y: 0 }, { x: 70, y: 50 }, { x: 0, y: 50 }];
  return {
    ...createStarterOutdoorPlan(),
    boundary,
    nodes: [{ id: '00000000-0000-4000-8000-000000000001', kind: 'entry', name: '南门', position: { x: 35, y: 0 }, verification: 'user-confirmed', notes: '' }],
    zones: [],
    facilities: [],
    routes: [],
    workers: [],
  };
}

function summaryLine(record: ActivityMatrixRecord): string {
  const positive = record.positive;
  const zonesWithContent = positive.zones.filter(zone => zone.facilityCount > 0).length;
  const disconnected = positive.zones.filter(zone => zone.completion === 'complete' && zone.roadConnections === 0).length;
  return [
    record.activityId.padEnd(18),
    `区 ${String(positive.zoneCount).padStart(2)}`,
    `件 ${String(positive.facilityCount).padStart(4)}`,
    `路 ${String(positive.roadCount).padStart(2)}`,
    `铺 ${String(Math.round(positive.pavedM2)).padStart(4)}㎡`,
    `有内容区 ${String(zonesWithContent).padStart(2)}`,
    `缺件 ${(positive.missingRoles.join('、') || '无').padEnd(10)}`,
    `不足例 ${record.insufficient.zoneCount} 区 / ${record.insufficient.gaps.length} 缺口`,
    disconnected > 0 ? `标完成但没接路 ${disconnected}` : '',
  ].join(' | ');
}

describe('证据生成（R7）', () => {
  it('写出 15 类活动矩阵与三个代表场景的真实方案', async () => {
    mkdirSync(evidenceDir, { recursive: true });
    const records = await runActivityMatrix();
    writeFileSync(join(evidenceDir, 'matrix.json'), JSON.stringify(records, null, 2), 'utf8');
    writeFileSync(join(evidenceDir, 'matrix.md'), renderMatrixMarkdown(records) + '\n', 'utf8');
    for (const record of records) console.log(summaryLine(record));

    for (const item of representatives) {
      const result = await buildEventLayout({
        plan: representativePlan(),
        activity: { id: item.id, params: { guests: item.guests }, rawText: item.text },
        seed: 20261205,
        limits: { maxFacilities: 400 },
      });
      writeFileSync(join(evidenceDir, `${item.id}.json`), JSON.stringify({
        id: item.id,
        label: item.label,
        text: item.text,
        guests: item.guests,
        plan: result.plan,
        report: result.report,
        rules: result.rules,
      }, null, 2), 'utf8');
      console.log(`[代表场景] ${item.label}：${result.plan.zones.length} 区 / ${result.plan.facilities.length} 件 / ${result.plan.routes.length} 路 / ${result.report.gaps.length} 缺口`);
    }
    expect(records).toHaveLength(15);
  }, 120000);
});
