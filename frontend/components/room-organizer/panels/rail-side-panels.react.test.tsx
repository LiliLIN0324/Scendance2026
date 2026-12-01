// @vitest-environment jsdom

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { isNavExpanded } from '../lib/nav-chrome';

const here = dirname(fileURLToPath(import.meta.url));

describe('左轨主入口面板', () => {
  it('keeps the venue panel in the left column, not canvas overlays', () => {
    const source = readFileSync(join(here, '../room-organizer.tsx'), 'utf8');
    expect(source).not.toContain("sidePanel === 'bingo'");
    expect(source).not.toContain('<BingoPanel');
    // S3：VenueLibraryPanel 生产零入口已删除。
    expect(source).not.toContain('<VenueLibraryPanel');
    expect(source).not.toContain('AgentReopenCard');
    expect(source).not.toMatch(/venueLibraryOpen\s*&&\s*<VenueLibraryPanel/);
    expect(source).not.toContain('<MapRailButton');
    expect(source).not.toContain('aria-label="场地资料"');
    expect(source).not.toContain('aria-label="生成与场地观感"');
    expect(source).toContain('onOpenReference:');
    const agentSource = readFileSync(join(here, 'agent-panel.tsx'), 'utf8');
    expect(agentSource).not.toContain('你可以做什么');
    expect(agentSource).not.toContain('id="ap-capabilities"');
  });

  it('expands the left card when a side panel is open without Bingo', () => {
    expect(isNavExpanded({ agentCollapsed: true, sidebarCollapsed: true, sidePanel: 'venue' })).toBe(true);
  });

  it('mutually excludes Bingo dialogue from side panels in render guards', () => {
    const source = readFileSync(join(here, '../room-organizer.tsx'), 'utf8');
    expect(source).toContain('agentPanelVisible = (!agentCollapsed || agentClosing) && !sidePanel');
    expect(source).toContain('agentPanelOpen = !agentCollapsed && !agentClosing && !sidePanel');
    // 2026-12-01：左栏不再分屏——Bingo 卡在生成/拍摄/私信/消息/户外素材卡占栏时都不渲染，
    // 保证栏里始终只有一张卡（用户：「侧边不要出现这种半屏」）。
    expect(source).toContain('!captureOpen && !generationOpen && !personChat && !messagesOpen && agentPanelVisible && !businessCardOpen && !assetLane && !resourcePanelOpen && <AgentPanel');
  });

  it('combines object entries into assets and keeps planning as a separate rail action', () => {
    const source = readFileSync(join(here, '../room-organizer.tsx'), 'utf8');
    const rail = source.slice(source.indexOf('<nav className="sc-mode-rail-primary"'), source.indexOf('<RailMessagesButton'));
    expect(rail.match(/aria-label="素材"/g)).toHaveLength(1);
    expect(rail.match(/aria-label="规划"/g)).toHaveLength(1);
    expect(rail).not.toMatch(/aria-label="(?:空间|物料|户外规划)"/);
    expect(rail).toContain('aria-controls="asset-browser"');
    expect(source).toContain('<AssetBrowser category={assetCategory}');
    expect(source).toContain("libraryPanelMode={planningOpen ? 'planning' : 'objects'}");
    expect(source).toContain('layers={<>');
    expect(source).toContain('inventory={<div id="outdoor-panel-host-inventory"');
    expect(source).not.toContain('aria-label="图层内容"');
    expect(source).not.toContain('aria-label="户外规划面板"');
    for (const name of ['levels', 'measure', 'annotate', 'layers', 'library', 'inventory']) {
      expect(source.match(new RegExp(`id="outdoor-panel-host-${name}"`, 'g'))).toHaveLength(1);
    }
  });
});
