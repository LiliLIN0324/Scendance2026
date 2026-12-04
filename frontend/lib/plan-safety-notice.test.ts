/**
 * 方案安全声明护栏（2026-12-05 第二十批）。
 *
 * 为什么补：这两行「未核验」声明是**唯一**跟着产物走的安全口径——它被写进四条导出
 * 路径：制作计划 HTML（`production-plan-export.ts`）、DXF、SVG、打印稿（`print.ts`）。
 * 任何一条被删短或改写，执行团队拿到的图纸就不再声明「出口、门洞、场地尺度、通行、
 * 疏散、消防、无障碍、核定人数均未核验」，而图纸本身看不出这个差别。AGENTS.md §九
 * 把「核对与通过与否」列为必须保留的事实句，这两行正是这类句子。
 *
 * 钉住：两行的原文、拼接方式（无分隔符，DXF/SVG/打印稿都靠它整体或逐行落版）、
 * 语义上仍是「未核验」而不是「已核验/通过」，以及四条导出路径仍然引用它
 * （防止某条导出路径重构时把声明悄悄摘掉）。
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { PLAN_SAFETY_DRAFT_LINES, PLAN_SAFETY_DRAFT_NOTICE } from './plan-safety-notice';

/** 声明必须出现的导出路径（相对本文件）。 */
const CONSUMERS = [
  '../lib/production-plan-export.ts',
  '../components/room-organizer/lib/plan-export/dxf.ts',
  '../components/room-organizer/lib/plan-export/svg.ts',
  '../components/room-organizer/lib/plan-export/print.ts',
];

function readSource(relative: string): string {
  return readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8');
}

describe('PLAN_SAFETY_DRAFT_*', () => {
  it('两行原文固定', () => {
    expect([...PLAN_SAFETY_DRAFT_LINES]).toEqual([
      '待核验草案：出口、门洞与场地尺度未核验。',
      '通行、疏散、消防、无障碍及核定人数未核验。',
    ]);
  });

  it('整段声明 = 两行无分隔符拼接（HTML/打印稿直接内嵌）', () => {
    expect(PLAN_SAFETY_DRAFT_NOTICE).toBe(PLAN_SAFETY_DRAFT_LINES.join(''));
    expect(PLAN_SAFETY_DRAFT_NOTICE).toBe(
      '待核验草案：出口、门洞与场地尺度未核验。通行、疏散、消防、无障碍及核定人数未核验。',
    );
  });

  it('每一行都自带「未核验」，不依赖另一行才成立', () => {
    for (const line of PLAN_SAFETY_DRAFT_LINES) expect(line).toContain('未核验');
    expect(PLAN_SAFETY_DRAFT_NOTICE).toContain('未核验');
  });

  it('覆盖的口径没有缺项：出口/门洞/场地尺度 + 通行/疏散/消防/无障碍/核定人数', () => {
    const all = PLAN_SAFETY_DRAFT_NOTICE;
    for (const term of ['出口', '门洞', '场地尺度', '通行', '疏散', '消防', '无障碍', '核定人数']) {
      expect(all).toContain(term);
    }
  });

  it('不出现任何「已核验 / 已通过」这类反向措辞', () => {
    for (const banned of ['已核验', '已通过', '核验通过', '符合规范', '合规']) {
      expect(PLAN_SAFETY_DRAFT_NOTICE).not.toContain(banned);
    }
  });

  it('整段不含换行/制表/多余空格（否则 HTML 与 DXF 落版会错位）', () => {
    expect(PLAN_SAFETY_DRAFT_NOTICE).not.toMatch(/[\r\n\t]/);
    expect(PLAN_SAFETY_DRAFT_NOTICE).not.toMatch(/ {2,}/);
    expect(PLAN_SAFETY_DRAFT_NOTICE).toBe(PLAN_SAFETY_DRAFT_NOTICE.trim());
  });

  it('四条导出路径都仍然引用这份声明', () => {
    for (const relative of CONSUMERS) {
      const source = readSource(relative);
      expect(source).toMatch(/from '[^']*plan-safety-notice'/);
      expect(source).toMatch(/PLAN_SAFETY_DRAFT_(NOTICE|LINES)/);
    }
  });

  it('声明确实被落到产物里，而不是只 import 不用', () => {
    // HTML 制作计划与打印稿用整段；DXF 与 SVG 逐行落版（行距分别 0.2 m / 14 px）。
    expect(readSource('../lib/production-plan-export.ts')).toContain('PLAN_SAFETY_DRAFT_NOTICE');
    expect(readSource('../components/room-organizer/lib/plan-export/print.ts')).toContain('PLAN_SAFETY_DRAFT_NOTICE');
    expect(readSource('../components/room-organizer/lib/plan-export/dxf.ts')).toContain('PLAN_SAFETY_DRAFT_LINES.forEach');
    expect(readSource('../components/room-organizer/lib/plan-export/svg.ts')).toContain('PLAN_SAFETY_DRAFT_LINES.map');
  });
});
