import { describe, expect, it } from 'vitest';
import { agentTools, offeredToolsFor } from '../supabase/functions/_shared/agent-runner.ts';
import { packsForRequest, renderToolPackCatalog, toolPayloadChars } from '../supabase/functions/_shared/agent-tool-packs.ts';

/** 一套「室内、联网可用、生成可用」的默认条件；各用例只覆盖自己关心的字段。 */
const indoor = {
  instruction: '把桌子往左挪半米',
  webReady: true,
  placeReady: true,
  forceSubmit: false,
  generationReady: true,
  enabled: true,
  hasOutdoor: false,
};

const names = (tools: ReturnType<typeof offeredToolsFor>) => tools.map(tool => tool.function.name);

describe('工具包预判', () => {
  it('一句话里没有任何专门需求时，只预判核心', () => {
    expect(packsForRequest(indoor)).toEqual([]);
  });

  it('要定制物件时预判建模包', () => {
    expect(packsForRequest({ ...indoor, instruction: '定制一个 2 米宽的柜台' })).toContain('fabrication');
    expect(names(offeredToolsFor({ ...indoor, instruction: '定制一个 2 米宽的柜台' }))).toContain('create_parametric_model');
  });

  it('提到人数与课时桌椅时预判组团包', () => {
    expect(packsForRequest({ ...indoor, instruction: '给 30 人摆课桌' })).toContain('seating');
  });

  it('要查资料时预判检索包；联网没开就不给', () => {
    expect(packsForRequest({ ...indoor, instruction: '查一下这家酒店的评价' })).toContain('research');
    expect(packsForRequest({ ...indoor, instruction: '查一下这家酒店的评价', webReady: false, placeReady: false })).not.toContain('research');
  });

  it('户外请求预判户外包（仍受既有 planObservation 闸约束）', () => {
    const tools = offeredToolsFor({ ...indoor, hasOutdoor: true, instruction: '把场地分成三个区' });
    expect(names(tools)).toContain('prepare_plan_zones');
  });
});

describe('工具载荷', () => {
  it('室内典型请求首轮工具载荷降到全量的六成以下', () => {
    const tools = offeredToolsFor(indoor);
    const chars = toolPayloadChars(tools);
    // 实测：全量 31,166 → 核心 9 个 14,798（约 47%）。阈值留一档余量，防止后续悄悄回退。
    expect(chars).toBeLessThan(15500);
    expect(chars).toBeLessThan(toolPayloadChars(agentTools) * 0.6);
  });

  it('户外典型请求不超过 22500 字符（实测 21,729，全量 31,166）', () => {
    const tools = offeredToolsFor({ ...indoor, hasOutdoor: true, instruction: '把场地分成三个区并排好动线' });
    expect(toolPayloadChars(tools)).toBeLessThan(22500);
  });

  it('开关关闭时回到全量清单，且不发 load_tools', () => {
    // 户外全开才能和「全量 31,166」对得上：不传 hasOutdoor 时户外工具本来就被既有闸挡住。
    const tools = offeredToolsFor({ ...indoor, hasOutdoor: true, enabled: false });
    const all = names(tools);
    expect(all).not.toContain('load_tools');
    expect(all).toContain('create_parametric_model');
    expect(all).toContain('search_web');
    expect(all).toContain('prepare_plan_zones');
    expect(toolPayloadChars(tools)).toBeGreaterThan(30000);
  });

  it('收口轮只留提交类工具，不发 load_tools', () => {
    const all = names(offeredToolsFor({ ...indoor, forceSubmit: true }));
    expect(all).toContain('submit_candidates');
    expect(all).not.toContain('load_tools');
    expect(all).not.toContain('create_parametric_model');
  });

  it('核心工具在任何预判下都发', () => {
    const all = names(offeredToolsFor(indoor));
    for (const name of ['get_scene', 'inspect_zone', 'find_free_areas', 'validate_candidate', 'submit_candidates', 'update_plan']) {
      expect(all).toContain(name);
    }
  });

  it('remember 只在记忆开关打开时发放', () => {
    expect(names(offeredToolsFor(indoor))).not.toContain('remember');
    expect(names(offeredToolsFor({ ...indoor, memoryEnabled: true }))).toContain('remember');
  });
});

describe('包目录', () => {
  it('四个包都在目录里，且不夹带工具长说明', () => {
    const catalog = renderToolPackCatalog();
    for (const pack of ['outdoor', 'fabrication', 'research', 'seating']) expect(catalog).toContain(pack);
    expect(catalog.length).toBeLessThan(600);
  });

  it('全量工具表本身远大于任一包目录', () => {
    expect(toolPayloadChars(agentTools)).toBeGreaterThan(renderToolPackCatalog().length * 20);
  });
});

describe('研究子代理开关', () => {
  const research = { ...indoor, instruction: '查一下这家酒店的评价' };

  it('开启时主循环只给 research_site，不再直连 search_web/fetch_page', () => {
    const all = names(offeredToolsFor({ ...research, researchSubagent: true }));
    expect(all).toContain('research_site');
    expect(all).not.toContain('search_web');
    expect(all).not.toContain('fetch_page');
  });

  it('关闭时保留旧直连，且看不到 research_site', () => {
    const all = names(offeredToolsFor({ ...research, researchSubagent: false }));
    expect(all).toContain('search_web');
    expect(all).toContain('fetch_page');
    expect(all).not.toContain('research_site');
  });

  it('研究包加载后能看到 research_site', () => {
    const all = names(offeredToolsFor({ ...research, researchSubagent: true, loaded: ['research'] }));
    expect(all).toContain('research_site');
  });

  it('地点查询不受子代理开关影响', () => {
    const all = names(offeredToolsFor({ ...research, researchSubagent: true }));
    expect(all).toContain('search_places');
  });
});
