import {describe,expect,it} from 'vitest';
import {parseAgentRunEvents} from './agent-run-events';

const started={seq:1,tool:'get_scene',stage:'started',outcome:null,errorCode:null};
const finished={seq:2,tool:'get_scene',stage:'finished',outcome:'success',errorCode:null};
const thought={seq:1,kind:'thought',round:1,thought:'先盘点场地已有物件，再决定挪哪些。',tool:null,stage:null,outcome:null,errorCode:null,argsSummary:null,durationMs:null};
describe('safe agent tool observations',()=>{
 it('accepts ordered pages and an unchanged empty cursor',()=>{
  expect(parseAgentRunEvents({events:[started,finished],nextCursor:2,mayBeIncomplete:true},0).events).toHaveLength(2);
  expect(parseAgentRunEvents({events:[],nextCursor:2,mayBeIncomplete:true},2).nextCursor).toBe(2);
 });
 it('accepts the new server shape (kind/round/thought) and old rows without kind',()=>{
  const withKind={...started,kind:'tool',round:null,thought:null,argsSummary:null,durationMs:null};
  const page=parseAgentRunEvents({events:[withKind],nextCursor:1,mayBeIncomplete:true},0);
  expect(page.events).toHaveLength(1);expect(page.thoughts).toHaveLength(0);
 });
 it('splits thought frames from tool receipts while keeping one seq order',()=>{
  const page=parseAgentRunEvents({events:[thought,{...started,seq:2,kind:'tool'},{...finished,seq:3,kind:'tool'}],nextCursor:3,mayBeIncomplete:true},0);
  expect(page.thoughts).toEqual([thought]);
  expect(page.events.map(event=>event.seq)).toEqual([2,3]);
  expect(page.nextCursor).toBe(3);
 });
 it('rejects thought frames that carry tool fields or break the bounds',()=>{
  for(const frame of [
   {...thought,round:0}, {...thought,round:7}, {...thought,thought:''}, {...thought,thought:'x'.repeat(401)},
   {...thought,tool:'get_scene'}, {...thought,kind:'tool'}, {...thought,private:'PRIVATE'},
  ]) expect(()=>parseAgentRunEvents({events:[frame],nextCursor:1,mayBeIncomplete:true},0)).toThrow();
 });
 it('rejects duplicate/out-of-order sequences and misleading cursors',()=>{
  expect(()=>parseAgentRunEvents({events:[finished,started],nextCursor:1,mayBeIncomplete:true},0)).toThrow();
  expect(()=>parseAgentRunEvents({events:[finished,finished],nextCursor:2,mayBeIncomplete:true},0)).toThrow();
  expect(()=>parseAgentRunEvents({events:[started],nextCursor:2,mayBeIncomplete:true},0)).toThrow();
  expect(()=>parseAgentRunEvents({events:[started],nextCursor:1,mayBeIncomplete:true},1)).toThrow();
 });
 it('rejects unknown tools, unapproved errors, raw arguments and started-as-success',()=>{
  for(const event of [
   {...started,tool:'private_content'}, {...started,arguments:'SECRET'}, {...started,outcome:'success'},
   {...finished,outcome:'failed',errorCode:'SECRET'}, {...finished,errorCode:'INVALID_TOOL_INPUT'},
  ]) expect(()=>parseAgentRunEvents({events:[event],nextCursor:event.seq,mayBeIncomplete:true},0)).toThrow();
 });
});

describe('任务清单帧',()=>{
 const item=(id:string,label:string,status='pending')=>({id,label,status});
 const plan=(seq:number,items:unknown[])=>({seq,kind:'plan',plan:{items},tool:null,stage:null,outcome:null,errorCode:null,argsSummary:null,durationMs:null,round:null,thought:null});
 it('把清单帧从工具回执和自述里分出来，不占工具序号',()=>{
  const page=parseAgentRunEvents({events:[plan(1,[item('a','读场地')]),{...started,seq:2,kind:'tool'},plan(3,[item('a','读场地','done'),item('b','试排','doing')])],nextCursor:3,mayBeIncomplete:true},0);
  expect(page.events.map(event=>event.seq)).toEqual([2]);
  expect(page.plan?.items.map(entry=>entry.status)).toEqual(['done','doing']);
  expect(page.nextCursor).toBe(3);
 });
 it('没有清单帧时 plan 为 null，不编空清单',()=>{
  expect(parseAgentRunEvents({events:[started],nextCursor:1,mayBeIncomplete:true},0).plan).toBeNull();
 });
 it('迁移后每行都带 plan 列时旧帧仍能读，不因 null 报错',()=>{
  const page=parseAgentRunEvents({events:[
   {...started,plan:null},
   {...finished,seq:2,plan:null},
   {...thought,seq:3,plan:null},
   {seq:4,kind:'plan',plan:{items:[{id:'a',label:'读场地',status:'done'}]},tool:null,stage:null,outcome:null,errorCode:null,thought:null,round:null,argsSummary:null,durationMs:null},
  ],nextCursor:4,mayBeIncomplete:true},0);
  expect(page.events).toHaveLength(2);
  expect(page.thoughts).toHaveLength(1);
  expect(page.plan?.items[0]?.status).toBe('done');
 });
 it('拒绝失控的清单：未知状态、超长、超项数、带工具字段',()=>{
  for(const frame of [
   plan(1,[{id:'a',label:'读场地',status:'done!'}]),
   plan(1,[item('a','x'.repeat(41))]),
   plan(1,[item('a','')]),
   plan(1,Array.from({length:9},(_,index)=>item(`p${index}`,'一步'))),
   plan(1,[]),
   {...plan(1,[item('a','读场地')]),tool:'get_scene'},
   {...plan(1,[item('a','读场地')]),private:'PRIVATE'},
  ]) expect(()=>parseAgentRunEvents({events:[frame],nextCursor:1,mayBeIncomplete:true},0)).toThrow();
 });
});
