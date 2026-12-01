/**
 * Observations describe tool execution or a bounded per-round self-report.
 *
 * A tool frame is a receipt: which whitelisted tool started/finished and with
 * what categorical outcome. It never carries model text or safety approval.
 *
 * A thought frame is the model's own visible sentence for one round, normalized
 * and truncated. It is contextual help for the user, not evidence, not a tool
 * result and never provider reasoning: `reasoning_content`/`reasoning_details`
 * stay in worker memory for the next provider request only.
 */
export const agentEventTools=['get_scene','search_resources','search_places','search_web','fetch_page','inspect_zone','find_free_areas','prepare_seating_candidate','prepare_shared_seating_candidate','create_parametric_model','inspect_materials','customize_material','validate_candidate','submit_candidates','get_bom','start_lux3d_model','get_outdoor_plan','prepare_plan_zones','prepare_plan_facilities','prepare_plan_routes','prepare_plan_workers','validate_plan_candidate','submit_plan_candidates'] as const;
export const agentEventErrors=['INVALID_TOOL_INPUT','UNKNOWN_TOOL','AGENT_TOOL_FAILED','CANDIDATE_GEOMETRY_CONFLICT','CANDIDATES_NOT_DISTINCT','DIMENSION_CONFLICT','INVALID_SELECTION','INVALID_MATERIAL_TARGET','OBJECT_LOCKED','OBJECT_NOT_FOUND','OUT_OF_BOUNDS','STRUCTURAL_COLLISION','RESOURCE_NOT_FOUND','PREPARED_CANDIDATE_NOT_FOUND','VALIDATED_CANDIDATE_NOT_FOUND','SEATING_ALLOCATION_CONFLICT','SEATING_ALLOCATION_UNCONFIRMED','SEATING_SPEC_CONFLICT','SEATING_SPEC_UNCONFIRMED','PLACE_SEARCH_FAILED','PLACE_SEARCH_UNAVAILABLE','PLAN_UNKNOWN_TEMPLATE','PLAN_UNKNOWN_ZONE','PLAN_UNKNOWN_NODE','PLAN_CANDIDATE_NOT_FOUND'] as const;
export type AgentEventTool=typeof agentEventTools[number];
export type AgentEvent={tool:AgentEventTool;stage:'started'|'finished';outcome:'success'|'failed'|'unknown'|null;errorCode:string|null;argsSummary?:string|null;durationMs?:number|null};
/** Bounds shared by the store, the runner and the client parser. */
export const agentThoughtMaxChars=400;
export const agentThoughtMaxRound=6;
export type AgentThought={round:number;thought:string};
/**
 * Normalize one round's visible self-report. Null when the model said nothing
 * usable, so the caller emits no frame instead of an empty one.
 *
 * Control characters and `<think>` wrappers are dropped, whitespace collapses to
 * single spaces, and the result is truncated by code point to the fixed bound.
 */
export function agentThoughtText(value:string|null|undefined):string|null{
 if(typeof value!=='string')return null;
 const text=value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g,' ').replace(/<\/?think>/gi,' ').replace(/\s+/g,' ').trim();
 if(!text)return null;
 const points=Array.from(text);
 return points.length<=agentThoughtMaxChars?text:`${points.slice(0,agentThoughtMaxChars-1).join('')}…`;
}
/**
 * Build the frame for one model round. Visible model text wins; a round that only
 * produced tool calls is summarized by those whitelisted tool names, which is a
 * fact about the request, not an interpretation of the model's reasoning.
 */
export function agentRoundThought(round:number,content:string|null|undefined,toolNames:readonly string[]):AgentThought|null{
 if(!Number.isInteger(round)||round<1||round>agentThoughtMaxRound)return null;
 const visible=agentThoughtText(content);
 if(visible)return {round,thought:visible};
 if(!toolNames.length)return null;
 const fallback=agentThoughtText(`本轮准备调用工具：${toolNames.join('、')}。`);
 return fallback?{round,thought:fallback}:null;
}
export function agentEventTool(value:string):value is AgentEventTool{return (agentEventTools as readonly string[]).includes(value);}
/**
 * 任务清单：模型自己列出的、可核对的子任务，整表提交、整表覆盖。
 *
 * 为什么单独一种帧：清单回答「还要做哪几件事」，工具回执回答「刚做了什么」。
 * 拿工具回执倒推清单就是前端替模型编计划；拿清单冒充回执就是把承诺当结果。
 * 两者分帧，前端才能同时给出「已完成 N/M」和真实执行过程。
 *
 * 清单只是一份计划，不是完成证明：某项标 done 只代表模型这么说。
 */
export const agentPlanMaxItems=8;
export const agentPlanLabelMaxChars=40;
export const agentPlanIdMaxChars=24;
export const agentPlanStatuses=['pending','doing','done','skipped'] as const;
export type AgentPlanStatus=typeof agentPlanStatuses[number];
export interface AgentPlanItem{id:string;label:string;status:AgentPlanStatus}
export interface AgentPlan{items:AgentPlanItem[]}
function agentPlanText(value:unknown,max:number):string|null{
  if(typeof value!=='string')return null;
  const text=value.replace(/[\u0000-\u001f\u007f]/g,' ').replace(/\s+/g,' ').trim();
  if(!text)return null;
  const points=Array.from(text);
  return points.length<=max?text:`${points.slice(0,max-1).join('')}…`;
}
/**
 * 归一化模型给的清单项。非法项直接丢掉（不猜状态），按首次出现的 id 去重，
 * 超过上限截断；一项都不剩时返回 null，调用方据此不发帧。
 */
export function agentPlanFromItems(value:unknown):AgentPlan|null{
  if(!Array.isArray(value))return null;
  const items:AgentPlanItem[]=[];
  const seen=new Set<string>();
  for(const raw of value){
    if(!raw||typeof raw!=='object'||Array.isArray(raw))continue;
    const item=raw as Record<string,unknown>;
    const status=typeof item.status==='string'&&(agentPlanStatuses as readonly string[]).includes(item.status)?item.status as AgentPlanStatus:null;
    if(!status)continue;
    const label=agentPlanText(item.label,agentPlanLabelMaxChars);
    if(!label)continue;
    const id=agentPlanText(item.id,agentPlanIdMaxChars)??`p${items.length+1}`;
    if(seen.has(id))continue;
    seen.add(id);
    items.push({id,label,status});
    if(items.length>=agentPlanMaxItems)break;
  }
  return items.length?{items}:null;
}
/** A returned response may encode a failed operation despite the call completing normally. */
export function agentEventOutcome(tool:AgentEventTool,value:unknown,expectedCandidates?:number):Pick<AgentEvent,'outcome'|'errorCode'> {
  if(!value||typeof value!=='object'||Array.isArray(value))return {outcome:'unknown',errorCode:null};
  const item=value as Record<string,unknown>;
  const code=typeof item.code==='string'&&(agentEventErrors as readonly string[]).includes(item.code)?item.code:null;
  if(typeof item.code==='string')return {outcome:'failed',errorCode:code};
  if(tool==='validate_candidate')return {outcome:item.valid===true?'success':item.valid===false?'failed':'unknown',errorCode:null};
  if(tool==='prepare_seating_candidate'||tool==='prepare_shared_seating_candidate'){
    // A partial layout or no prepared handle is a returned result, not a fulfilled request.
    if(!Number.isSafeInteger(item.shortfall)||Number(item.shortfall)!==0||typeof item.preparedId!=='string'||! /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(item.preparedId))return {outcome:'unknown',errorCode:null};
    return {outcome:'success',errorCode:null};
  }
  if(tool==='validate_plan_candidate')return {outcome:item.valid===true?'success':item.valid===false?'failed':'unknown',errorCode:null};
  if(tool==='prepare_plan_zones'||tool==='prepare_plan_facilities'||tool==='prepare_plan_routes'||tool==='prepare_plan_workers'){
    return typeof item.preparedId==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(item.preparedId)?{outcome:'success',errorCode:null}:{outcome:'unknown',errorCode:null};
  }
  if(tool==='submit_plan_candidates'){
    if(!Number.isSafeInteger(item.accepted)||Number(item.accepted)<0||Number(item.accepted)>3)return {outcome:'unknown',errorCode:null};
    const errors=Array.isArray(item.errors)?item.errors:[];
    const first=errors.find((entry:unknown)=>entry&&typeof entry==='object'&&typeof (entry as {code?:unknown}).code==='string'&&(agentEventErrors as readonly string[]).includes((entry as {code:string}).code)) as {code:string}|undefined;
    return Number(item.accepted)===0?{outcome:'failed',errorCode:first?.code??null}:{outcome:'success',errorCode:null};
  }
  if(tool==='submit_candidates'){
    if(!Number.isSafeInteger(item.accepted)||Number(item.accepted)<0||Number(item.accepted)>3)return {outcome:'unknown',errorCode:null};
    const errors=Array.isArray(item.errors)?item.errors:[];
    const first=errors.find((entry:unknown)=>entry&&typeof entry==='object'&&typeof (entry as {code?:unknown}).code==='string'&&(agentEventErrors as readonly string[]).includes((entry as {code:string}).code)) as {code:string}|undefined;
    if(Number(item.accepted)===0)return {outcome:'failed',errorCode:first?.code??null};
    const expected=Number.isSafeInteger(expectedCandidates)&&Number(expectedCandidates)>=1&&Number(expectedCandidates)<=3?Number(expectedCandidates)
      :Number.isSafeInteger(item.expected)&&Number(item.expected)>=1&&Number(item.expected)<=3?Number(item.expected):null;
    return item.partial===true||expected===null||Number(item.accepted)!==expected?{outcome:'unknown',errorCode:null}:{outcome:'success',errorCode:null};
  }
  return {outcome:'success',errorCode:null};
}
