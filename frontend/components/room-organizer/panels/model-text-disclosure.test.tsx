/**
 * 模型原文披露护栏（2026-12-05 第二十二批）。
 *
 * 为什么补：这个组件只有三行，但它是**模型生成内容与验收结论之间的那道墙**——
 * 提案卡、创意工坊、材质定制三处都把模型原文塞进它里面。少了它或者把声明改软，
 * 用户就会把「模型这么说」读成「场地核过了」。同口径的导出声明已由
 * `lib/plan-safety-notice.test.ts` 钉住，这里钉界面这一侧。
 *
 * 钉住：默认折叠（原文不自动铺开）、标题里就带「未经核验」、声明段逐字、
 * 口径词无缺项、不出现反向措辞、声明在原文之前、声明是正文而不是 title/aria-label，
 * 以及三处生产调用点仍然把模型原文包在披露里（读源码，钉住出现次数）。
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ModelTextDisclosure } from './model-text-disclosure';

const PANELS_DIR = fileURLToPath(new URL('.', import.meta.url));

const SUMMARY = '查看模型原文（未经核验）';
const NOTICE = '以下为模型生成内容，不代表消防、疏散、无障碍、容量或其他规范验收；请独立核验。';

/** 声明必须点到的口径词：少一个，用户就可能以为那一类已被核过。 */
const REQUIRED_TERMS = ['模型生成内容', '消防', '疏散', '无障碍', '容量', '规范验收', '独立核验'] as const;

/** 绝不能出现的反向措辞：把「未核验」说成「已核验」比不说更危险。 */
const FORBIDDEN_TERMS = ['已核验', '已通过', '符合规范', '合规', '验收通过', '保证'] as const;

const markup = (children: JSX.Element = <p>模型原文</p>): string =>
  renderToStaticMarkup(<ModelTextDisclosure>{children}</ModelTextDisclosure>);

const readPanel = (name: string): string => readFileSync(join(PANELS_DIR, name), 'utf8');

/** 取出每个 <ModelTextDisclosure>…</ModelTextDisclosure> 的内部文本。 */
function disclosures(source: string): string[] {
  return [...source.matchAll(/<ModelTextDisclosure[^>]*>([\s\S]*?)<\/ModelTextDisclosure>/g)].map(
    (match) => match[1] ?? '',
  );
}

describe('ModelTextDisclosure 披露口径', () => {
  it('默认折叠：details 不带 open，模型原文不会自动铺开', () => {
    const html = markup();
    expect(html).toContain('<details class="sc-model-text">');
    expect(/<details[^>]*\sopen/.test(html)).toBe(false);
  });

  it('折叠标题里就带「未经核验」：不展开也知道这不是结论', () => {
    expect(markup()).toContain(`<summary>${SUMMARY}</summary>`);
    expect(SUMMARY).toContain('未经核验');
  });

  it('声明段逐字保留，且七个口径词一个不缺', () => {
    const html = markup();
    expect(html).toContain(`<p>${NOTICE}</p>`);
    for (const term of REQUIRED_TERMS) expect(NOTICE, term).toContain(term);
  });

  it('声明段不出现任何反向措辞', () => {
    for (const term of FORBIDDEN_TERMS) expect(NOTICE, term).not.toContain(term);
  });

  it('顺序固定：标题 → 声明 → 模型原文（先读到「不代表」，再读到原文）', () => {
    const html = markup(<p>第一版方案</p>);
    const summaryAt = html.indexOf(SUMMARY);
    const noticeAt = html.indexOf(NOTICE);
    const bodyAt = html.indexOf('第一版方案');
    expect(summaryAt).toBeGreaterThanOrEqual(0);
    expect(noticeAt).toBeGreaterThan(summaryAt);
    expect(bodyAt).toBeGreaterThan(noticeAt);
  });

  it('声明是正文 <p>，不是 title / aria-label（屏幕阅读器读得到）', () => {
    const html = markup();
    expect(html).toContain(`<p>${NOTICE}</p>`);
    expect(html).not.toContain('aria-label');
    expect(html).not.toContain('title=');
  });

  it('模型原文原样渲染在披露里（不裁剪、不转义成纯文本）', () => {
    const html = markup(<p data-testid="raw">第一版方案</p>);
    expect(html).toContain('data-testid="raw"');
    expect(html).toContain('第一版方案');
  });
});

describe('三处生产调用点仍把模型原文包在披露里', () => {
  it('agent-proposal-card：模型解释只有一处，且就在披露里', () => {
    const source = readPanel('agent-proposal-card.tsx');
    expect(source).toContain("import { ModelTextDisclosure } from './model-text-disclosure'");
    expect(source.match(/<ModelTextDisclosure/g) ?? []).toHaveLength(1);
    expect(disclosures(source).some((block) => block.includes('modelExplanation'))).toBe(true);
  });

  it('creative-studio：四处披露分别盖住模型原文、评估结论、候选说明与提案解释', () => {
    const source = readPanel('creative-studio.tsx');
    expect(source).toContain("import { ModelTextDisclosure } from './model-text-disclosure'");
    expect(source.match(/<ModelTextDisclosure/g) ?? []).toHaveLength(4);
    const blocks = disclosures(source);
    for (const expression of ['modelText', 'evaluation.message', 'proposal.explanation']) {
      expect(blocks.some((block) => block.includes(expression)), expression).toBe(true);
    }
  });

  it('material-customization：模型建议的理由与提案解释各一处披露', () => {
    const source = readPanel('material-customization.tsx');
    expect(source).toContain("import { ModelTextDisclosure } from './model-text-disclosure'");
    expect(source.match(/<ModelTextDisclosure/g) ?? []).toHaveLength(2);
    const blocks = disclosures(source);
    for (const expression of ['seed.reason', 'proposal.explanation']) {
      expect(blocks.some((block) => block.includes(expression)), expression).toBe(true);
    }
  });
});
