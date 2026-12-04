/**
 * 挂载点与唯一性护栏（2026-12-05 第二十三批，纯 fs 扫描，跑 node 环境）。
 *
 * 钉两件事：
 * 1. `ap-document-sources` 这套卡形只有「已读资料」与「场地调研来源」两处用——
 *    后者注释写死「唯一的来源列表，不另建第二处」，谁再开第三处来源列表立刻红。
 * 2. 两个组件各自只在 `panels/agent-panel.tsx` 挂一次，且必须真的把 agent 的数据传进去
 *    （`research={agent.venueResearch}` / `documents={agent.documents}`）——挂空等于没有披露。
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const FRONTEND_ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const SOURCE_ROOTS = ['app', 'components', 'lib'] as const;
const DOCUMENT_SOURCES = 'components/room-organizer/components/agent-document-sources.tsx';
const RESEARCH_SOURCES = 'components/room-organizer/components/agent-research-sources.tsx';
const AGENT_PANEL = 'components/room-organizer/panels/agent-panel.tsx';

function isSourceFile(name: string): boolean {
  if (!/\.(ts|tsx)$/.test(name)) return false;
  if (/\.d\.ts$/.test(name) || /\.test\.(ts|tsx)$/.test(name)) return false;
  return true;
}

function* walk(dir: string): Generator<string> {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      if (entry === 'node_modules' || entry === '__testfixtures__') continue;
      yield* walk(full);
      continue;
    }
    if (isSourceFile(entry)) yield full;
  }
}

function productionFiles(): Array<{ rel: string; text: string }> {
  const files: Array<{ rel: string; text: string }> = [];
  for (const root of SOURCE_ROOTS) {
    for (const file of walk(join(FRONTEND_ROOT, root))) {
      files.push({ rel: relative(FRONTEND_ROOT, file).split(sep).join('/'), text: readFileSync(file, 'utf8') });
    }
  }
  return files;
}

const FILES = productionFiles();
const countOf = (text: string, needle: string): number => text.split(needle).length - 1;

describe('来源披露卡的唯一性与挂载点', () => {
  it('ap-document-sources 卡形只在这两个组件里出现（不另建第二处来源列表）', () => {
    const users = FILES.filter(file => file.text.includes('ap-document-sources')).map(file => file.rel).sort();
    expect(users).toEqual([DOCUMENT_SOURCES, RESEARCH_SOURCES]);
  });

  it('已读资料卡只在 agent-panel 挂一次，且真的传了 agent.documents', () => {
    const panel = FILES.find(file => file.rel === AGENT_PANEL);
    expect(panel).toBeDefined();
    expect(countOf(panel!.text, '<AgentDocumentSources')).toBe(1);
    expect(countOf(panel!.text, 'documents={agent.documents}')).toBe(1);
  });

  it('场地调研来源卡只在 agent-panel 挂一次，且真的传了 agent.venueResearch', () => {
    const panel = FILES.find(file => file.rel === AGENT_PANEL);
    expect(panel).toBeDefined();
    expect(countOf(panel!.text, '<AgentResearchSources')).toBe(1);
    expect(countOf(panel!.text, 'research={agent.venueResearch}')).toBe(1);
  });

  it('两个组件都从自己的模块 import，没有第二份实现', () => {
    const panel = FILES.find(file => file.rel === AGENT_PANEL)!.text;
    expect(panel).toContain("from '../components/agent-document-sources'");
    expect(panel).toContain("from '../components/agent-research-sources'");
    const definers = FILES.filter(file => file.text.includes('export function AgentDocumentSources') || file.text.includes('export function AgentResearchSources'))
      .map(file => file.rel).sort();
    expect(definers).toEqual([DOCUMENT_SOURCES, RESEARCH_SOURCES]);
  });
});
