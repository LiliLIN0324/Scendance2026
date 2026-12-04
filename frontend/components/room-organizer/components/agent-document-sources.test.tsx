// @vitest-environment jsdom
/**
 * 已读资料披露卡护栏（2026-12-05 第二十三批）。
 *
 * 为什么补：这是「模型这轮读了哪些资料、每份提取出几段」的唯一披露口。坏掉的表现是
 * 份数/段数不对或那句口径句被改写——用户据此判断模型答得有没有依据，错了会直接误判。
 * 组件只有 15 行、纯渲染，零测试。
 */
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { AgentDocumentSources } from './agent-document-sources';
import type { AgentDocument } from '../lib/agent-documents';

const NOTICE = '文字已提取，完整内容保留在当前活动对话；每轮只引用相关段落。';

function doc(init: {
  id: string;
  name: string;
  sections?: Array<{ location: string; text: string }>;
  warnings?: string[];
}): AgentDocument {
  return {
    id: init.id,
    name: init.name,
    format: 'pdf',
    extractedAt: '2026-12-01T00:00:00.000Z',
    sections: init.sections ?? [],
    warnings: init.warnings ?? [],
  };
}

describe('AgentDocumentSources 已读资料披露', () => {
  it('没有资料就不渲染任何节点（不留一个空的「已读资料 · 0 份」）', () => {
    const { container } = render(<AgentDocumentSources documents={[]} />);
    expect(container.innerHTML).toBe('');
  });

  it('外层是带名字的 details，摘要写清份数', () => {
    const { container } = render(
      <AgentDocumentSources documents={[doc({ id: 'a', name: '合同.pdf' }), doc({ id: 'b', name: '清单.xlsx' })]} />,
    );
    const outer = container.firstElementChild as HTMLElement;
    expect(outer.tagName).toBe('DETAILS');
    expect(outer.className).toBe('ap-document-sources');
    expect(outer.getAttribute('aria-label')).toBe('本次对话资料');
    expect(outer.querySelector(':scope > summary')?.textContent).toBe('已读资料 · 2 份');
  });

  it('份数跟着资料走：1 份就是 1 份', () => {
    const { container } = render(<AgentDocumentSources documents={[doc({ id: 'a', name: '合同.pdf' })]} />);
    expect(container.querySelector('summary')?.textContent).toBe('已读资料 · 1 份');
  });

  it('每份资料一个 details，摘要写「文件名 · N 段」，顺序按传入', () => {
    const { container } = render(
      <AgentDocumentSources documents={[
        doc({ id: 'a', name: '合同.pdf', sections: [{ location: '第 1 页', text: '甲方' }, { location: '第 2 页', text: '乙方' }] }),
        doc({ id: 'b', name: '清单.xlsx', sections: [{ location: 'Sheet1', text: '桌椅' }] }),
      ]} />,
    );
    const inner = Array.from(container.querySelectorAll('details.ap-document-source'));
    expect(inner.map(node => node.querySelector(':scope > summary')?.textContent)).toEqual([
      '合同.pdf · 2 段',
      '清单.xlsx · 1 段',
    ]);
  });

  it('每份资料都带那句口径句，逐字不改（它解释了为什么只有摘录）', () => {
    const { container } = render(
      <AgentDocumentSources documents={[doc({ id: 'a', name: '合同.pdf' }), doc({ id: 'b', name: '清单.xlsx' })]} />,
    );
    const texts = Array.from(container.querySelectorAll('p')).map(node => node.textContent);
    expect(texts.filter(text => text === NOTICE)).toHaveLength(2);
    expect(NOTICE).toContain('文字已提取');
    expect(NOTICE).toContain('每轮只引用相关段落');
  });

  it('告警逐条渲染；没有告警的资料不多出一条空 <p>', () => {
    const { container } = render(
      <AgentDocumentSources documents={[
        doc({ id: 'a', name: '有告警.pdf', sections: [{ location: '第 1 页', text: '正文' }], warnings: ['第 3 页表格未提取', '扫描件分辨率低'] }),
        doc({ id: 'b', name: '无告警.pdf', sections: [{ location: '第 1 页', text: '正文' }] }),
      ]} />,
    );
    const [withWarnings, without] = Array.from(container.querySelectorAll('details.ap-document-source'));
    const warned = Array.from(withWarnings.querySelectorAll('p')).map(node => node.textContent);
    expect(warned).toContain('第 3 页表格未提取');
    expect(warned).toContain('扫描件分辨率低');
    // 无告警那份：1 条口径句 + 1 段正文 = 2 条 <p>
    expect(without.querySelectorAll('p')).toHaveLength(2);
  });

  it('每段渲染成「位置（加粗）+ 正文」，位置不丢', () => {
    const { container } = render(
      <AgentDocumentSources documents={[doc({
        id: 'a',
        name: '合同.pdf',
        sections: [{ location: '第 1 页', text: '甲方：某某公司' }, { location: '第 2 页', text: '乙方：某某场馆' }],
      })]} />,
    );
    const paragraphs = Array.from(container.querySelectorAll('details.ap-document-source div > p'));
    expect(paragraphs).toHaveLength(2);
    expect(paragraphs[0].querySelector('strong')?.textContent).toBe('第 1 页');
    expect(paragraphs[0].textContent).toBe('第 1 页甲方：某某公司');
    expect(paragraphs[1].querySelector('strong')?.textContent).toBe('第 2 页');
    expect(paragraphs[1].textContent).toBe('第 2 页乙方：某某场馆');
  });

  it('段落区限高可滚：资料再长也不会把整张卡片撑爆', () => {
    const { container } = render(
      <AgentDocumentSources documents={[doc({ id: 'a', name: '合同.pdf', sections: [{ location: '第 1 页', text: '正文' }] })]} />,
    );
    const scroller = container.querySelector('details.ap-document-source > div') as HTMLElement;
    expect(scroller.style.maxHeight).toBe('200px');
    expect(scroller.style.overflow).toBe('auto');
  });

  it('零段资料也照样列出（份数是 1，不是 0），只是段数为 0', () => {
    const { container } = render(<AgentDocumentSources documents={[doc({ id: 'a', name: '空文件.txt' })]} />);
    expect(container.querySelector('summary')?.textContent).toBe('已读资料 · 1 份');
    expect(container.querySelector('details.ap-document-source > summary')?.textContent).toBe('空文件.txt · 0 段');
    expect(container.querySelectorAll('details.ap-document-source div > p')).toHaveLength(0);
  });
});
