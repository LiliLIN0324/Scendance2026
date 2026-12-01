import {describe,expect,it} from 'vitest';
import {buildRunChecklist,runningTool} from './agent-run-plan';
import type {AgentRunEvent} from './agent-run-events';

type Row=Pick<AgentRunEvent,'seq'|'tool'|'stage'|'outcome'>;
const started=(seq:number,tool:AgentRunEvent['tool']):Row=>({seq,tool,stage:'started',outcome:null});
const finished=(seq:number,tool:AgentRunEvent['tool'],outcome:'success'|'failed'|'unknown'='success'):Row=>({seq,tool,stage:'finished',outcome});

describe('当前动作',()=>{
 it('只看还没收尾的那一次调用',()=>{
  expect(runningTool([started(1,'get_scene')])).toBe('get_scene');
  expect(runningTool([started(1,'get_scene'),finished(2,'get_scene')])).toBeNull();
 });
 it('同一种工具重复调用按调用配对，不按名字一刀切',()=>{
  const events=[started(1,'find_free_areas'),finished(2,'find_free_areas'),started(3,'find_free_areas')];
  expect(runningTool(events)).toBe('find_free_areas');
  const closed=[...events,finished(4,'find_free_areas')];
  expect(runningTool(closed)).toBeNull();
 });
 it('多件事同时开着时取最后开始的那一件',()=>{
  expect(runningTool([started(1,'search_web'),started(2,'inspect_zone')])).toBe('inspect_zone');
 });
});

describe('固定流水线清单',()=>{
 it('按真实回执点亮关卡，没发生过的保持未做',()=>{
  const view=buildRunChecklist({plan:null,runningLabel:null,events:[
   started(1,'get_scene'),finished(2,'get_scene'),
   started(3,'find_free_areas'),finished(4,'find_free_areas'),
   started(5,'validate_candidate'),
  ]});
  expect(view?.source).toBe('pipeline');
  expect(view?.total).toBe(6);
  expect(view?.rows.map(row=>row.status)).toEqual(['done','done','pending','doing','pending','pending']);
  expect(view?.done).toBe(2);
  // 清单里已经亮着「检查方案」，不再另说一句当前动作
  expect(view?.currentLabel).toBeNull();
 });
 it('纯检索/问答不套流水线，也不画 0/6',()=>{
  const view=buildRunChecklist({plan:null,runningLabel:'检索网页',events:[started(1,'search_web'),finished(2,'search_web')]});
  expect(view).toBeNull();
 });
 it('失败的关卡标出来，不算完成',()=>{
  const view=buildRunChecklist({plan:null,runningLabel:null,events:[
   started(1,'validate_candidate'),finished(2,'validate_candidate','failed'),
  ]});
  expect(view?.rows.find(row=>row.id==='check')?.status).toBe('failed');
  expect(view?.done).toBe(0);
 });
 it('同一关先失败后成功，以成功为准',()=>{
  const view=buildRunChecklist({plan:null,runningLabel:null,events:[
   started(1,'validate_candidate'),finished(2,'validate_candidate','failed'),
   started(3,'validate_candidate'),finished(4,'validate_candidate','success'),
  ]});
  expect(view?.rows.find(row=>row.id==='check')?.status).toBe('done');
 });
});

describe('模型清单',()=>{
 it('模型给过清单就用它，不混进流水线的六关',()=>{
  const view=buildRunChecklist({plan:{items:[
   {id:'metro',label:'统计三处 800 米内地铁站',status:'done'},
   {id:'hotel',label:'统计 3 公里内三星级以上酒店',status:'doing'},
   {id:'drive',label:'核实周六 15:30 驾车时长',status:'pending'},
  ]},runningLabel:null,events:[started(1,'search_places')]});
  expect(view?.source).toBe('plan');
  expect(view?.total).toBe(3);
  expect(view?.done).toBe(1);
  expect(view?.rows[1]?.status).toBe('doing');
  expect(view?.currentLabel).toBeNull();
 });
 it('清单里没有 doing 项时，当前动作单独说一句',()=>{
  const view=buildRunChecklist({plan:{items:[{id:'a',label:'读场地',status:'done'},{id:'b',label:'试排',status:'pending'}]},
   runningLabel:'试排课桌椅',events:[started(1,'prepare_seating_candidate')]});
  expect(view?.currentLabel).toBe('试排课桌椅');
 });
 it('清单只看状态，不从工具回执反推勾选',()=>{
  // 回执说检查过了，但模型没把清单里那一项标 done：以清单为准，不替它勾。
  const view=buildRunChecklist({plan:{items:[{id:'check',label:'检查方案',status:'pending'}]},
   runningLabel:null,events:[started(1,'validate_candidate'),finished(2,'validate_candidate')]});
  expect(view?.rows[0]?.status).toBe('pending');
  expect(view?.done).toBe(0);
 });
 it('跳过项不算完成，也不显示成待办',()=>{
  const view=buildRunChecklist({plan:{items:[{id:'a',label:'统计物料',status:'skipped'}]},runningLabel:null,events:[]});
  expect(view?.rows[0]?.status).toBe('skipped');
  expect(view?.done).toBe(0);
 });
});
