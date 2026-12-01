import {describe,expect,it} from 'vitest';
import type {AgentEventTool} from '../../supabase/functions/_shared/agent-events';
import {CATALOG_TOOLS,TOOL_CATALOG,TOOL_GROUPS,WHITELIST_TOOLS,summarizeToolUsage,toolLabel} from './agent-tool-usage';

const ev=(tool:AgentEventTool,stage:'started'|'finished',outcome:'success'|'failed'|'unknown'|null=null)=>({tool,stage,outcome});

describe('工具目录',()=>{
 it('与共享白名单一一对应，新增工具不会默默漏掉',()=>{
  expect([...CATALOG_TOOLS].sort()).toEqual([...WHITELIST_TOOLS].sort());
  expect(new Set(CATALOG_TOOLS).size).toBe(CATALOG_TOOLS.length);
 });
 it('每个工具都落在已登记的组里，中文名不重复',()=>{
  const groups=new Set(TOOL_GROUPS.map(group=>group.id));
  for(const entry of TOOL_CATALOG){
   expect(groups.has(entry.group)).toBe(true);
   expect(entry.label.length).toBeGreaterThan(0);
   expect(entry.hint.length).toBeGreaterThan(0);
  }
  expect(new Set(TOOL_CATALOG.map(entry=>entry.label)).size).toBe(TOOL_CATALOG.length);
 });
 it('目录能查中文名，未知工具不现编名字',()=>{
  expect(toolLabel('get_scene')).toBe('读取场景');
  expect(toolLabel('private_tool')).toBe('private_tool');
 });
});

describe('工具用量',()=>{
 it('一次调用=一条 started，finished 不重复计次',()=>{
  const summary=summarizeToolUsage([ev('get_scene','started'),ev('get_scene','finished','success')]);
  expect(summary.calls).toBe(1);
  expect(summary.kinds).toBe(1);
  const row=summary.rows.find(entry=>entry.tool==='get_scene')!;
  expect(row.calls).toBe(1);expect(row.failed).toBe(0);expect(row.running).toBe(0);
 });
 it('失败与进行中分开记，不合并成一次',()=>{
  const summary=summarizeToolUsage([ev('search_web','started'),ev('search_web','finished','failed'),ev('search_web','started')]);
  const row=summary.rows.find(entry=>entry.tool==='search_web')!;
  expect(row.calls).toBe(2);expect(row.failed).toBe(1);expect(row.running).toBe(1);
  expect(summary.calls).toBe(2);
 });
 it('没用过的工具留在目录里记 0，不从表里消失',()=>{
  const summary=summarizeToolUsage([ev('get_scene','started')]);
  expect(summary.rows).toHaveLength(TOOL_CATALOG.length);
  expect(summary.rows.find(entry=>entry.tool==='get_bom')?.calls).toBe(0);
 });
 it('没有事件时没有任何计数',()=>{
  const summary=summarizeToolUsage([]);
  expect(summary.calls).toBe(0);expect(summary.kinds).toBe(0);
 });
});
